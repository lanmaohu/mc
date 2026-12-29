import { randomUUID } from 'node:crypto';
import { getArenaBounds } from '../arenaRules.js';
import { CASTLE_SPAWN } from '../castleBuilder.js';
import { FEIYU_LANDMARK_SITES } from '../feiyuLandmarkLayout.js';
import { inPark, protectedSnowCell } from '../snow/layout.js';
import { landingRisk } from '../teleportSafety.js';
import { appendSalvageLedger } from '../salvageLedger.js';
import { canBuild, canClaim, canTransfer, landContains, landConflict, landReserved, LAND_COST, LAND_ITEMS } from '../landRules.js';
import { canChat, chatEmote, chatLength, normalizeChat } from '../chatRules.js';

const floorIds = new Set([1,2,3,4,5,6,8,10,11,14,35]);
const homeName = value => normalizeChat(value) && chatLength(value) <= 12 ? normalizeChat(value) : null;
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const near = (a,b,r) => Math.abs(a.x-b.x)<=r && Math.abs(a.z-b.z)<=r;
const inBox = (b,x,z) => b && x>=b.minX && x<=b.maxX && z>=b.minZ && z<=b.maxZ;
const atCore = (p,h) => Math.hypot(p.x-h.x,p.y-1.75-h.y,p.z-h.z)<=4;
const anchor = p => ({x:Math.round(p.x), z:Math.round(p.z), y:Math.round(p.y-2.25)+0.5});

export function readHomes(data) {
  if (data === undefined) return { version:1, revision:0, plots:[], receipts:[] };
  if (data?.version !== 1 || !Number.isSafeInteger(data.revision) ||
      !Array.isArray(data.plots) || !Array.isArray(data.receipts) || data.plots.some(h =>
        !validId(h?.id) || !homeName(h.name) || typeof h.owner !== 'string' || !h.owner ||
        !Number.isSafeInteger(h.x) || !Number.isSafeInteger(h.z) || !Number.isFinite(h.y) ||
        !Array.isArray(h.members) || h.members.length>4 || !Array.isArray(h.people) ||
        !h.box || Object.entries(h.box).some(([k,n])=>!LAND_ITEMS.includes(k) || !Number.isInteger(n) || n<0 || n>99))) {
    throw new Error('领地存档格式不支持，已停止载入');
  }
  return data;
}

export function landAt(room, cell) {
  return room.homes?.plots.find(h=>landContains(h,cell)) ?? null;
}

export function reservedForHome(room,x,z) {
  return room.homes?.plots.some(h=>near(h,{x,z},11)) ?? false;
}

// Index edited columns, including saved air. Rebuild only after an edit or map swap.
function locationError(room,p,pos,read) {
  const {x,y,z}=pos;
  if (![x,z].every(v=>Number.isSafeInteger(v) && Math.abs(v)<1e6) ||
      y< -2.5 || y>29.5 || Math.abs(p.y-1.75-y)>.12 ||
      !floorIds.has(read(x,y-.5,z)) || read(x,y+.5,z) || read(x,y+1.5,z)) return '请站在平坦的实心地面上';
  if (room.homes.plots.some(h=>landConflict(h,pos))) return '请和其他领地至少留出一格通道';
  const big=room.largeCastle?.site;
  const arena=room.arena?.site && getArenaBounds(room.arena.site);
  if (landReserved(pos,(i,j)=>{
    const point={x:i,z:j};
    return near(point,CASTLE_SPAWN,24) || inBox(arena,i,j) || inPark(i,j) || protectedSnowCell(i,8,j) ||
      (Math.abs(i-32)<=3 && j>=-144 && j<=32) ||
      (room.castle?.generated && near(point,room.castle,16)) ||
      (big && (near(point,big,25) || (Math.abs(i-big.x)<=11 && j>=big.z && j<=big.z+70))) ||
      FEIYU_LANDMARK_SITES.some(s=>near(point,s,10));
  })) return '这里是公共区域，请换一块空地';
  const map=room.blockChanges;
  if (!room.landIndex || room.landIndex.map!==map || room.landIndex.revision!==map.revision) {
    const columns=new Set();
    for (const cell of map.values()) columns.add(cell.x+','+cell.z);
    room.landIndex={map,revision:map.revision,columns};
  }
  if (landReserved(pos,(i,j)=>room.landIndex.columns.has(i+','+j))) return '这里已有建筑或挖掘记录，请换一块空地';
  return '';
}

function landing(room,p,h,read) {
  let best, score=Infinity;
  for(let dx=-3;dx<=3;dx++) for(let dz=-3;dz<=3;dz++) {
    const distance=Math.hypot(dx,dz);
    if(distance>3) continue;
    const x=h.x+dx,z=h.z+dz;
    for (let y=h.y-3;y<=h.y+3;y++) {
      const cost=distance+Math.abs(y-h.y);
      if (cost>=score || Math.hypot(distance,y-h.y)>3 || y< -2.5 || y>29.5 || !floorIds.has(read(x,y-.5,z)) ||
          read(x,y+.5,z) || read(x,y+1.5,z)) continue;
      if (landingRisk({x,y:y+.875,z},false,room.tnt.fuses).ids.length ||
          [...room.players.values()].some(q=>q!==p && q.joined && !q.isDead &&
            Math.hypot(q.x-x,q.z-z)<1 && Math.abs(q.y-1.75-y)<1.75)) continue;
      best={x,y,z};
      score=cost;
    }
  }
  return best;
}

export function createCommunity({room,activeOwner,sendJson,saveRoom,ownsProfileWrite,read,blocked,now=Date.now}) {
  const invites=new Map(), chats=new Map();
  let serial=0;
  const eligible=p=>p?.community && p.joined && !p.inGame && !p.removed && activeOwner(p);
  const name=p=>p.displayName || p.name;
  const send=(p,msg)=>sendJson(p.socket,msg);
  const each=fn=>{for(const p of room.players.values()) if(eligible(p)) fn(p);};
  const myPlot=key=>room.homes.plots.find(h=>h.owner===key);
  const label=(key,fallback)=>{
    for(const p of room.players.values()) if(activeOwner(p)===key) return name(p);
    return fallback;
  };

  function snapshot(p) {
    const key=eligible(p);
    if(!key) return;
    return { revision:room.homes.revision, plots:room.homes.plots.map(h=>{
      const own=key===h.owner;
      const plot={id:h.id,name:h.name,x:h.x,y:h.y,z:h.z,style:h.style,
        host:label(h.owner,h.host),own,build:canBuild(h,key)};
      if(own) plot.members=h.people.map(m=>({id:m.id,name:label(m.key,m.name)}));
      return plot;
    }) };
  }

  function chat(p,m) {
    const key=eligible(p);
    if(!key || !validId(m.id)) return;
    const reply=error=>send(p,{type:'chat_result',id:m.id,error});
    const last=chats.get(key), time=now();
    if(last?.ids.includes(m.id)) return reply('');
    if(!canChat(last?.at??null,time)) return reply('说话太快啦，2 秒后再发吧');
    const text=m.emote===undefined?normalizeChat(m.text):chatEmote(m.emote);
    if(!text) return reply('请输入 1–60 字的单行消息');
    const tag=last?.tag??randomUUID();
    chats.set(key,{at:time,tag,ids:[...(last?.ids??[]).slice(-29),m.id]});
    const bubble=!!p.isActive && !p.isCrouching && !p.isDead &&
      !(room.profiles.get(key)?.potionEffects?.invisibilityPotion>time);
    const msg={type:'room_chat',seq:++serial,tag,from:p.id,author:name(p),text,bubble};
    each(q=>send(q,msg));
    reply('');
  }

  function disconnect(p) {
    for(const [id,v] of invites) if(v.source===p.id || v.target===p.id) invites.delete(id);
  }

  function request(p,m) {
    const key=eligible(p);
    if(!key || !validId(m.id)) return;
    const {id,action}=m, data=room.homes;
    const reply=(error='',extra={})=>send(p,{type:'home_result',action,id,error,...extra});
    const fail=error=>reply(error,{homes:snapshot(p)});
    const current=myPlot(key);
    const prior=data.receipts.find(r=>r.owner===key && r.id===id);
    if(prior || action==='query') {
      return reply(prior?'':'操作未确认，请检查家园状态',{homes:snapshot(p),ledger:room.profiles.get(key)?.salvageLedger});
    }
    if(p.arenaInside) return fail('竞技场内无法使用家园');
    const pos=anchor(p);
    if(action==='preview') {
      if(p.nextPreview>now()) return;
      p.nextPreview=now()+140;
      return reply(locationError(room,p,pos,read),{pos});
    }
    if(p.isDead || p.hp<=0) return fail('请复活后再试');
    if(action==='box') {
      if(!current || !atCore(p,current)) return fail('请靠近自家核心 4 格内');
      return reply('',{box:current.box});
    }
    if(action==='return') {
      if(!current || !p.isActive || blocked(p,key)) return fail('当前状态无法回家');
      const spot=landing(room,p,current,read);
      if(!spot) return fail('家附近没有安全落点，已留在原地');
      return reply('',{spot});
    }
    for(const [token,v] of invites) if(v.expires<=now()) invites.delete(token);
    if(action==='invite') {
      const target=room.players.get(m.target), other=eligible(target);
      if(!current || !other || key===other || current.members.includes(other)) return fail('请选择同房未加入的朋友');
      if(current.members.length>=4) return fail('共建好友已满 4 人');
      if([...invites.values()].some(v=>v.source===p.id && v.target===target.id)) return fail('邀请已发出，请等待回应');
      const token=randomUUID();
      invites.set(token,{source:p.id,target:target.id,guest:other,owner:key,plot:current.id,revision:current.revision,expires:now()+30000});
      send(target,{type:'home_invite',token,author:name(p),name:current.name});
      return reply('',{note:'邀请已发出，30 秒内有效'});
    }

    let h=current, invitation;
    if(action==='accept' || action==='decline') {
      invitation=invites.get(m.token);
      if(!invitation || invitation.target!==p.id || invitation.guest!==key) return fail('邀请已过期');
      h=myPlot(invitation.owner);
      if(action==='decline') {
        invites.delete(m.token);
        const sender=room.players.get(invitation.source);
        if(eligible(sender)) send(sender,{type:'home_note',note:name(p)+' 拒绝了共建邀请'});
        return reply('',{note:'已拒绝邀请'});
      }
      if(!h || h.id!==invitation.plot || h.revision!==invitation.revision ||
          eligible(room.players.get(invitation.source))!==h.owner || h.members.includes(key) ||
          h.members.length>=4) return fail('邀请已失效，请让领主重新邀请');
    } else if(action==='leave') {
      h=data.plots.find(v=>v.id===m.plot && v.members.includes(key));
      if(!h) return fail('已退出共建');
    } else if(action==='claim'?!!h:!h) return fail('每人只能拥有一块领地');
    if(!invitation && m.revision!==data.revision) return fail('领地已变化，请重新确认');
    let next=h && structuredClone(h), delta, note;
    switch(action) {
      case 'claim':
      case 'move': {
        const error=locationError(room,p,pos,read);
        if(error || !p.isActive || blocked(p,key) || pos.x!==m.x || pos.z!==m.z || pos.y!==m.y)
          return fail(error || '位置或状态已变化，请重新预览');
        if(!h) {
          const title=homeName(m.title);
          if(!title) return fail('请填写 1–12 字家名');
          next={id:randomUUID(),name:title,host:name(p),owner:key,members:[],people:[],box:{},style:'wood'};
          delta=Object.fromEntries(Object.entries(LAND_COST).map(([k,n])=>[k,-n]));
        }
        Object.assign(next,pos);
        note=h?'搬迁成功，旧址保护已解除':'已安家「'+next.name+'」';
        break;
      }
      case 'accept':
        next.members.push(key);
        next.people.push({id:randomUUID(),key,name:name(p)});
        note='已加入「'+next.name+'」';
        break;
      case 'leave':
      case 'remove': {
        const member=h.people.find(v=>action==='leave'?v.key===key:v.id===m.member);
        if(!member) return fail('未找到这位共建者');
        next.members=h.members.filter(k=>k!==member.key);
        next.people=h.people.filter(v=>v.key!==member.key);
        note=action==='leave'?'已退出共建':'已移除共建者';
        break;
      }
      case 'rename':
        next.name=homeName(m.title);
        if(!next.name) return fail('请填写 1–12 字家名');
        break;
      case 'style':
        if(!['wood','flower','off'].includes(m.style)) return fail('请选择陈列样式');
        next.style=m.style;
        break;
      case 'transfer':
        if(!atCore(p,h)) return fail('请靠近自家核心 4 格内');
        if(!LAND_ITEMS.includes(m.key) || !Number.isSafeInteger(m.amount)) return fail('无效的存取数量');
        delta={[m.key]:-m.amount};
        break;
      case 'dissolve':
        if(Object.values(h.box).some(n=>n>0)) return fail('解散前请清空私人箱');
        next=null;
        note='已解散，原建筑仍在';
        break;
      default: return fail('无效的家园操作');
    }
    const old=room.profiles.get(key), session=p.saveSession, seq=session.savedSequence;
    let profile;
    if(delta) {
      if(!old || !ownsProfileWrite(p,key,m) || !Number.isSafeInteger(m.saveSequence) || m.saveSequence!==seq+1)
        return fail('请等背包同步后重试');
      if(action==='transfer') {
        if(!canTransfer(old.inventory,h.box,m.key,m.amount)) return fail('数量不足或超过 99 个');
        next.box[m.key]=(h.box[m.key]??0)+m.amount;
      } else if(!canClaim(old.inventory)) return fail('需要 8 原木、4 石头和 1 铁矿石');
      const ledger=appendSalvageLedger(old.salvageLedger,delta);
      if(!ledger) return fail('库存异常，操作已取消');
      profile={...old,inventory:{...old.inventory},salvageLedger:ledger,updatedAt:now()};
      for(const [k,n] of Object.entries(delta)) profile.inventory[k]=(profile.inventory[k]??0)+n;
      room.profiles.set(key,profile);
      session.savedSequence=m.saveSequence;
    }
    const revision=data.revision+1;
    const plots=data.plots.filter(v=>v!==h);
    if(next) {
      next.revision=revision;
      plots.push(next);
    }
    room.homes={...data,revision,plots,receipts:[...data.receipts.filter(r=>r.owner!==key).slice(-255),{owner:key,id}]};
    if(saveRoom()===null) {
      room.homes=data;
      if(profile) {room.profiles.set(key,old);session.savedSequence=seq;}
      return fail('保存失败，未扣材料');
    }
    if(invitation) invites.delete(m.token);
    if(h) for(const [token,v] of invites) {
      if(v.plot===h.id && v.revision===h.revision) {
        if(!next || ['move','rename'].includes(action)) invites.delete(token);
        else v.revision=revision;
      }
    }
    reply('',{note:note??'已保存',ledger:profile?.salvageLedger,
      box:action==='transfer'?next.box:undefined,homes:snapshot(p)});
    each(q=>{if(q!==p) send(q,{type:'home_state',homes:snapshot(q)});});
  }
  return {chat,request,snapshot,disconnect};
}
