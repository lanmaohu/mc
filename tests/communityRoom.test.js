import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {once} from 'node:events';
import {fixture,until} from './authenticatedRoom.js';

const site={x:300,y:12.5,z:201};
const inventory={tree:20,stone:8,iron:4,door:1,bed:1};
const caps={community:true,p4:true,crouchSupported:true,roomDoorActions:true,bedsSupported:true,signsSupported:true};
const pose=(p,x=300,y=14.25,z=201,extra={})=>p.send({
  type:'player_update',x,y,z,isActive:true,hp:83,isDead:false,slot:2,heldItemKey:'tree',...extra
});
let serial=0;
async function home(p,action,data={}) {
  const id='act'+ ++serial;
  p.send({type:'home_action',action,id,saveSession:p.init.saveSession,...data});
  return until(()=>p.messages.find(m=>m.type==='home_result' && m.id===id),action);
}
const next=(p,type)=>until(()=>p.latest(type),type);

for(const mode of ['survival','freeplay']) test('AC01–08 authenticated '+mode+' claims, replays, revocation and restart',async t=>{
  const {login,world,file}=await fixture(t,{defaultMode:mode});
  const place={id:'p1',name:'旧地点',x:111,y:12,z:222};
  const old={quests:{records:[['OLD',{personal:{version:1,places:[place]}}]]},blocks:[[450,11,200,0]],notice:{revision:1,messages:[{id:1,authorName:'老玩家',text:'第一条公告'}]}};
  fs.writeFileSync(file,JSON.stringify(old));
  const users=await Promise.all(['房主','访客'].map(name=>login(name)));
  const clients=[];
  for(const user of users) {
    const p=await user.connect(await user.enter(),caps);
    clients.push(p);
    pose(p);
    p.save(1,4,{inventory,salvageLedger:{}});
    assert.ok((await next(p,'save_ack')).ok);
    assert.equal(p.init.worldMode,mode);
  }
  const claim={...site,title:'新房',revision:0,saveSequence:2};
  const results=await Promise.all(clients.map(p=>home(p,'claim',claim)));
  assert.equal(results.filter(m=>!m.error).length,1,JSON.stringify(results));
  const idx=results.findIndex(m=>!m.error);
  const a=clients[idx],b=clients[1-idx],owner=a.game.owner,guest=b.game.owner;
  assert.equal(world().profiles[owner].inventory.tree,12);
  assert.equal(world().profiles[guest].inventory.tree,20);
  assert.ok((await home(b,'box')).error);
  assert.equal((await next(b,'home_state')).homes.plots[0].members,undefined);
  assert.ok(!JSON.stringify(b.latest('home_state')).includes(owner));

  const cell={x:310,y:20,z:201};
  const batch={type:'block_changes',writerId:'a'.repeat(32),sequence:1,
    edits:[{...cell,blockId:3},{...cell,y:-2,blockId:0},{...cell,x:311,blockId:3}]};
  b.send(batch);
  assert.deepEqual((await next(b,'block_changes_ack')).denied,[0,1]);
  const saved=(x,y)=>world().blocks.find(c=>c[0]===x && c[1]===y);
  assert.ok(!saved(310,20) && !saved(310,-2));
  assert.equal(saved(311,20)[3],3);
  pose(b,311,21.25,203);
  a.send({type:'block_change',...cell,blockId:36});
  const sign=await until(()=>b.messages.find(m=>m.type==='block_change' && m.signId),'sign');
  b.send({type:'sign_write',...cell,signId:sign.signId,text:'篡改',original:''});
  assert.equal((await next(b,'sign_result')).ok,false);
  b.send({type:'block_change',...cell,blockId:0});
  await until(()=>b.messages.filter(m=>m.type==='block_change' && m.signId===sign.signId).length>=2,'mine correction');
  const save={saveSession:b.init.saveSession,saveSequence:3,inventory};
  b.send({type:'door_action',action:'place',requestId:'door',doorPosition:{...cell,x:309},...save});
  assert.equal((await next(b,'door_result')).ok,false);
  b.send({type:'bed_action',action:'place',id:'bed',target:{...cell,x:311,y:21},direction:2,...save});
  assert.equal((await next(b,'bed_result')).ok,false);

  const line={id:'line1',arenaRound:0,key:'tree',anchor:{...cell,x:311},start:{...cell,x:311,y:21},axis:'x',sign:-1,length:2};
  async function build(id,approve) {
    b.send({...line,id,type:'line_begin'});
    await until(()=>b.messages.some(m=>m.type==='line_result' && m.id===id && m.begun),'begin line');
    if(approve) await approve();
    b.send({...line,id,type:'line_commit',...save});
    const reply=await until(()=>b.messages.find(m=>m.type==='line_result' && m.id===id && !m.begun),'end line');
    assert.match(reply.error,/保护/);
    assert.ok(!saved(311,21) && !saved(310,21));
  }
  await build('line1');
  assert.equal((await home(a,'invite',{target:b.init.selfId})).error,'');
  const {token}=await next(b,'home_invite');
  assert.equal((await home(b,'accept',{token})).error,'');
  const state=await next(a,'home_state');
  const member=state.homes.plots[0].members[0].id;
  await build('line2',async()=>assert.equal((await home(a,'remove',{member,revision:2})).error,''));
  b.send(batch);
  await until(()=>b.messages.filter(m=>m.type==='block_changes_ack').length===2,'replay');
  pose(b,311,21.25,203,{isCrouching:true});
  b.send({type:'chat_send',id:'hello',text:'秘密临时消息'});
  assert.equal((await next(a,'room_chat')).bubble,false);
  assert.ok(!fs.readFileSync(file,'utf8').includes('秘密临时消息'));
  assert.deepEqual(world().notice.messages,old.notice.messages);
  assert.ok(saved(450,11));
  assert.deepEqual(world().quests.records.find(([k])=>k==='OLD')[1].personal.places,[place]);
  assert.equal(saved(310,20)[3],36);
  assert.equal(world().profiles[guest].inventory.tree,20);
  const trade={revision:3,key:'tree',amount:10,saveSequence:3};
  fs.renameSync(file,file+'.prev');
  fs.mkdirSync(file);
  try { assert.match((await home(a,'transfer',trade)).error,/保存失败/); }
  finally { fs.rmdirSync(file);fs.renameSync(file+'.prev',file); }
  const transfer=await home(a,'transfer',trade);
  assert.equal(transfer.error,'');
  a.send({type:'home_action',action:'transfer',id:transfer.id,...trade,saveSession:a.init.saveSession});
  await until(()=>a.messages.filter(m=>m.type==='home_result' && m.id===transfer.id).length===2,'duplicate transfer');
  a.save(4,4,{inventory,salvageLedger:{}});
  await until(()=>a.messages.filter(m=>m.type==='save_ack').length===2,'stale bag');
  assert.equal(world().profiles[owner].inventory.tree,2);
  assert.equal(world().homes.plots[0].box.tree,10);
  const device=await login(['房主','访客'][idx],true);
  const prompt=await device.enter();
  assert.ok(prompt.challenge);
  const switching=device.enter({confirm:prompt.challenge,role:'bajie',nickname:'新昵称'});
  const {nonce}=await next(a,'account_save');
  a.save(5,4,{handover:nonce,inventory,salvageLedger:{}});
  const second=await device.connect(await switching,caps);
  assert.equal(second.game.role,'bajie');
  assert.equal(second.game.nickname,'新昵称');
  assert.equal(second.init.homes.plots[0].own,true);
  assert.equal(second.init.savedProfile.inventory.tree,2);
  pose(second);
  assert.equal((await home(second,'box')).box.tree,10);
  const before=b.messages.length;
  assert.equal((await home(second,'invite',{target:b.init.selfId})).error,'');
  const renewal=await until(()=>b.messages.slice(before).find(m=>m.type==='home_invite'),'renewal');
  assert.equal((await home(b,'accept',{token:renewal.token})).error,'');
  second.socket.close();await once(second.socket,'close');
  b.send({type:'block_change',...cell,x:307,blockId:3});
  await until(()=>b.messages.some(m=>m.type==='block_change' && m.x===307 && m.blockId===3),'offline build');
  b.save(4,4,{inventory,salvageLedger:{}});
  await until(()=>b.messages.filter(m=>m.type==='save_ack').length===2,'offline save');
  assert.equal(saved(307,20)[3],3);
  b.socket.close();await once(b.socket,'close');
  const restarted=await fixture(t,{defaultMode:mode},world());
  // A separate loaded room with the restored serialized world must preserve protection even for a legacy client.
  const visitor=await restarted.login('新访客');
  const outsider=await visitor.join();
  assert.equal(outsider.init.homes,undefined);
  outsider.send({type:'block_change',...cell,blockId:0});
  // This client lacks signsSupported, so the server renders a sign as wood.
  assert.equal((await next(outsider,'block_change')).blockId,6);
  outsider.save(1,1);
  await next(outsider,'save_ack');
  assert.equal(restarted.world().blocks.find(c=>c[0]===310 && c[1]===20)[3],36);
  assert.equal(restarted.world().homes.plots[0].box.tree,10);
  assert.deepEqual(restarted.world().homes.plots[0].members,[guest]);
});
