import * as THREE from 'three';
import { canBubble } from './chatRules.js';
import { isSolidBlockId } from './voxelTerrain.js';

const cube=new THREE.BoxGeometry(1,1,1);
const paints=new Map();
function part(parent,color,x,y,z,w,h,d,overlay=false) {
  const key=color+'-'+overlay;
  if(!paints.has(key)) paints.set(key,new THREE.MeshBasicMaterial({
    color,transparent:overlay,opacity:overlay ? 0.85 : 1,depthTest:!overlay,depthWrite:!overlay
  }));
  const mesh=new THREE.Mesh(cube,paints.get(key));
  mesh.scale.set(w,h,d);
  mesh.position.set(x,y,z);
  parent.add(mesh);
}
function flag(group,x,y,z) {
  part(group,0x593e28,x,y+1,z,.06,2,.06);
  part(group,0xffd35a,x+.32,y+1.75,z,.64,.42,.05);
  part(group,0xffed92,x+.69,y+1.75,z,.11,.22,.05);
}

export class CommunityScene {
  group=new THREE.Group();
  boundary=new THREE.Group();
  bubbles=new Map();
  constructor(view) {
    this.view=view;
    view.scene.add(this.group,this.boundary);
  }
  homes(plots) {
    this.group.clear();
    for(const {x,y,z,style} of plots) {
      flag(this.group,x,y,z);
      if(style==='wood') {
        for(const offset of [.12,.5]) part(this.group,0xc78b4b,x+.48,y+offset,z,.78,.08,.34);
        for(const offset of [.16,.8]) part(this.group,0x845531,x+offset,y+.26,z,.07,.52,.34);
      } else if(style==='flower') {
        part(this.group,0xbb5d36,x+.43,y+.15,z,.36,.3,.36);
        part(this.group,0x79ce69,x+.43,y+.42,z,.06,.28,.06);
        part(this.group,0xff809f,x+.43,y+.59,z,.23,.17,.23);
      }
    }
  }
  outline(pos,bad=false) {
    const key=pos && [pos.x,pos.y,pos.z,bad].join();
    if(this.key===key) return;
    this.key=key;
    const group=this.boundary;
    group.clear();
    if(!pos) return;
    const color=bad?0xff5656:0x44ffed;
    group.position.set(pos.x,pos.y+.06,pos.z);
    for(const i of [-10.5,10.5]) {
      part(group,color,i,0,0,.08,.06,21,true);
      part(group,color,0,0,i,21,.06,.08,true);
      for(const j of [-10.5,10.5]) part(group,color,i,.6,j,.1,1.2,.1,true);
    }
    if(!pos.id) flag(group,0,0,0);
  }
  map(canvas,pos,bad) {
    const ctx=canvas.getContext('2d'),world=this.view.world;
    for(let x=-10;x<=10;x++) for(let z=-10;z<=10;z++) {
      let id;
      for(let y=pos.y+3.5;y>=pos.y-4.5;y--) {
        id=world.getTerrainBlockId(pos.x+x,y,pos.z+z);
        if(id) break;
      }
      ctx.fillStyle=!id?'#336788':[6,7,11,12].includes(id)?'#225c4c':id===8?'#b6965f':'#51966b';
      ctx.fillRect((x+10)*6,(z+10)*6,6,6);
    }
    if(bad) {
      ctx.strokeStyle='#ec5757bb';
      ctx.lineWidth=5;
      for(let i=-126;i<126;i+=13) {
        ctx.beginPath();ctx.moveTo(i,0);ctx.lineTo(i+126,126);ctx.stroke();
      }
    }
    ctx.fillStyle='#ffe179';
    ctx.fillRect(61,50,4,16);ctx.fillRect(62,50,12,8);
    ctx.lineWidth=4;
    ctx.strokeStyle=bad?'#ff5656':'#44ffed';
    ctx.strokeRect(1,1,124,124);
  }
  drop(id) {
    this.bubbles.get(id)?.node.remove();
    this.bubbles.delete(id);
  }
  clearBubbles() {for(const id of this.bubbles.keys()) this.drop(id);}
  clear() {
    this.clearBubbles();
    this.group.clear();
    this.outline(null);
  }
  add(m) {
    this.drop(m.from);
    if(!m.bubble || !this.view.mp.remotePlayersMap.has(m.from)) return;
    const node=document.createElement('div');
    node.className='cm-bubble';
    node.hidden=true;
    node.textContent=m.text;
    document.body.append(node);
    this.bubbles.set(m.from,{node,time:m.time});
    this.tick(true);
  }
  tick(enabled) {
    this.boundary.visible=this.group.visible=enabled;
    const {mp,player,world}=this.view;
    for(const [id,{time,node}] of this.bubbles) {
      const peer=mp.remotePlayersMap.get(id);
      const target=peer?.targetPos;
      const outOfRange=target && Math.hypot(target.x-player.position.x,
        target.y+peer.height-player.position.y,target.z-player.position.z)>16;
      if(!enabled || !peer?.isLocatable || outOfRange) {
        this.drop(id); continue;
      }
      const from=player.position, to=peer.targetPosition, distance=from.distanceTo(to);
      let occluded=false;
      if(distance<=16) {
        const point=new THREE.Vector3();
        for(let t=.2;t<distance-.2;t+=.2) {
          point.lerpVectors(from,to,t/distance);
          if(isSolidBlockId(world.getTerrainBlockId(Math.round(point.x),Math.round(point.y),Math.round(point.z)))) {
            occluded=true;break;
          }
        }
      }
      if(!canBubble({distance,age:Date.now()-time,occluded,isDead:peer.isDead,
        isInvisible:peer.isInvisible,isCrouching:peer.isCrouching})) {
        this.drop(id);continue;
      }
      to.y+=1.05;
      to.project(player.camera);
      node.hidden=Math.abs(to.z)>1 || Math.abs(to.x)>1 || Math.abs(to.y)>1;
      node.style.left=(to.x+1)*50+'%';
      node.style.top=(1-to.y)*50+'%';
    }
  }
}
