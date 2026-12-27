import test from 'node:test';
import assert from 'node:assert/strict';
import { naturalWonders, naturalBlockId } from '../scripts/server/combatTerrain.js';
import { createTerrainParams, VoxelTerrain } from '../scripts/voxelTerrain.js';
import { preserveChunks } from '../scripts/wonders/terrain.js';
import { available, book, collect, intact } from '../scripts/wonders/rules.js';
import { WeatherSchedule } from '../scripts/weatherSchedule.js';
import { RoomBlocks } from '../scripts/server/roomBlocks.js';
import { QuestWorld } from '../scripts/questWorld.js';

const at=(x,z)=>naturalWonders(x,z);
function build(x,z,blocked) {
  const terrain=new VoxelTerrain({width:32,height:32},{...createTerrainParams(),wildPreserve:blocked},
    {x:32*Math.floor(x/32),y:0,z:32*Math.floor(z/32)});
  terrain.generate();
  return terrain;
}
const pos=[[-48,-12],[-16,80],[19,78],[27,-14],[-29,-22],[56,44],[-18,13]];
test('eight wild discoveries have identical origins, supports and walkable spaces on both peers',()=>{
  const found=new Set();
  for(const [x,z] of pos) {
    const t=build(x,z);
    assert.deepEqual(t.wonders,at(x,z));
    for(const site of t.wonders) {
      if(book[site.kind] && intact(site,naturalBlockId)) found.add(site.kind);
    }
    for(let y=0;y<32;y++) assert.equal(t.getBlock(x-t.position.x,y,z-t.position.z).id,naturalBlockId(x,y,z));
  }
  assert.ok(Object.keys(book).slice(0,8).every(k=>found.has(k)));
});
test('walk from the plunge pool through the falls and reach hidden peaches, dig from fragments to amethyst',()=>{
  for(let z=-12;z>=-18;z--) for(const y of [11,12]) assert.equal(naturalBlockId(-48,y,z),0);
  assert.equal(naturalBlockId(-46,11,-17),45);
  assert.equal(naturalBlockId(-16,5,80),47);
  assert.equal(naturalBlockId(-16,7,80),0);
  assert.equal(at(-16,80).find(s=>s.kind==='shard').y,11);
});
test('legacy shafts and builds lock the old footprint once across reload, combat cache and copied maps',()=>{
  const changes=new RoomBlocks([['a',{x:-48,y:14,z:-12}]]);
  changes.wildPreserve=preserveChunks(null,changes);
  assert.deepEqual(changes.wildPreserve,['-64,-32']);
  assert.deepEqual(preserveChunks(null,{'-64,-32,16,14,20':0},true),changes.wildPreserve);
  const after=new RoomBlocks(changes);
  after.set('b',{x:-16,z:80,y:9});
  assert.deepEqual(preserveChunks(after.wildPreserve,after),changes.wildPreserve);
  const t=build(-48,-12,after.wildPreserve);
  assert.ok(!t.wonders.some(p=>p.kind==='falls'));
  assert.equal(naturalBlockId(-48,17,-14),3);
  assert.equal(naturalBlockId(-48,17,-14,after.wildPreserve),t.getBlock(16,17,18).id);
  assert.notEqual(t.getBlock(16,17,18).id,3);
  assert.equal(naturalBlockId(-16,5,80,after.wildPreserve),47);
});
test('storm clearing can create a timed rainbow and meteors land only on the right night',()=>{
  for(const r of [.1,.9]) {
    const w=new WeatherSchedule({random:()=>r});
    for(let j=0;j<106;j++) w.advance(1000,()=>null);
    assert.equal(w.rainbowMs>0,r<.64);
    w.advance(40000,()=>null);
    assert.equal(w.rainbowMs,0);
  }
  for(const dayCount of [1,2,3]) for(const timeOfDay of [.35,.8])
    assert.equal(available({kind:'meteor'},{timeOfDay,dayCount}),dayCount%2===1 && timeOfDay>=.6);
});
test('proximity, intact support, persistence, failure and replay checked before issuing a personal relic',()=>{
  let saved, ok=false;
  const q=new QuestWorld({clock:{dayCount:1,timeOfDay:.3},persist:next=>ok && (saved=next),read:naturalBlockId});
  q.sites=at;
  const p={x:27,y:13.25,z:-14,alive:true},msg={kind:'fox',x:27,z:-14};
  q.actors=new Map([['A',p]]);
  assert.equal(collect(q,'A',msg),'save_failed');
  assert.equal(q.record('A').finds,undefined);
  ok=true;
  assert.equal(collect(q,'A',{...msg,x:32}),'not_ready');
  assert.equal(collect(q,'A',{...msg,kind:'beetle'}),'not_ready');
  q.read=()=>0;
  assert.equal(collect(q,'A',msg),'not_ready');
  q.read=naturalBlockId;
  assert.equal(collect(q,'A',msg),'');
  const revision=q.revision;
  assert.equal(collect(q,'A',msg),'');
  assert.equal(q.revision,revision);
  assert.equal(new QuestWorld({clock:{},data:saved}).record('A').finds.fox,'狐狸宝匣');
});

import { stairs } from '../scripts/wonders/landmarks.js';
import { drawScene } from '../scripts/wonders/models.js';
import { atSpring } from '../scripts/wonders/rules.js';

const destinations=[[-49,3],[48,144],[-16,-80],[111,-15],[81,113],[-80,48],[-87,148],[-124,-137]];
test('mountain landmarks match the server, including their vertical collision and special routes',()=>{
  for(const [i,[x,z]] of destinations.entries()){
    const t=build(x,z);
    const p=t.wonders.find(p=>p.kind===Object.keys(book)[i+8]);
    assert.ok(p);
    assert.deepEqual(t.wonders,at(x,z));
    for(let y=0;y<32;y++) assert.equal(t.getBlock(x-t.position.x,y,z-t.position.z).id,naturalBlockId(x,y,z));
  }
  for(const [i,[dx,dz]] of stairs.entries()){
    const x=112+dx,z=-16+dz,y=14+Math.ceil(i*.68);
    assert.equal(naturalBlockId(x,y,z),6);
    for(let j=1;j<=3;j++) assert.equal(naturalBlockId(x,y+j,z),0);
    if(i) assert.ok(Math.abs(dx-stairs[i-1][0])+Math.abs(dz-stairs[i-1][1])===1);
  }
  for(let y=10;y<=19;y++) assert.equal(naturalBlockId(-16,y,-79),15);
  assert.equal(naturalBlockId(-16,19,-80),50);
  assert.equal(naturalBlockId(-80,18,48),0);
  assert.equal(naturalBlockId(-80,25,48),1);
  assert.equal(naturalBlockId(-124,4,-137),5);
  assert.equal(naturalBlockId(81,7,113),47);
  assert.ok(!intact(at(81,113).find(p=>p.kind==='fossil'),naturalBlockId));
});
test('oasis requires real water basin support, access, position and height',()=>{
  const sites=at(48,144),p={x:48,y:12.25,z:144};
  assert.ok(atSpring(sites,p,naturalBlockId));
  assert.ok(!atSpring(sites,{...p,x:51},naturalBlockId));
  assert.ok(!atSpring(sites,{...p,y:13.25},naturalBlockId));
  assert.ok(!atSpring(sites,p,()=>0));
});
test('aurora is animated only on selected nights, a rare gold butterfly upgrades the ordinary collection',()=>{
  const p={kind:'aurora'};
  const frame=t=>{const out=[];drawScene((...coords)=>out.push(coords),p,t);return out};
  assert.notDeepEqual(frame(0),frame(1));
  for (let dayCount=1;dayCount<=4;dayCount++) for(const timeOfDay of [.1,.78]){
    assert.equal(available(p,{dayCount,timeOfDay}),dayCount%2===0 && timeOfDay>.6);
  }
  const q=new QuestWorld({clock:{dayCount:1,timeOfDay:.3},persist:()=>true,read:naturalBlockId});
  q.sites=at;
  for(const [x,z,y,title] of [[19,78,13.25,'蝶翼书签'],[-87,148,11.25,'金蝶书签']]){
    q.actors=new Map([['A',{x,y,z,alive:true}]]);
    assert.equal(collect(q,'A',{kind:'wings',x,z}),'');
    assert.equal(q.record('A').finds.wings,title);
  }
});

import { pages } from '../scripts/wonders/view.js';
import { chapters } from '../scripts/wonders/rules.js';
test('every rarity chapter gives clues only before and after finding all sites, with no navigation or coordinates',()=>{
  const finds=Object.fromEntries(Object.entries(book).map(([k,v])=>[k,v[3]]));
  for(const [i,chapter] of chapters.entries()) for(const done of [false,true]){
    const markup=pages({wildPage:i+1,state:{finds:done?finds:{}},wild:{visible:new Set()}},
      (k,label)=>'<button data-q="'+k+'">'+label+'</button>','');
    assert.ok(markup.includes(chapter));
    const text=markup.replace(/<[^>]*>/g,' ');
    assert.doesNotMatch(text,/坐标|经度|纬度|指路|传送|[xyz]|-?\d+\s*[,，、]\s*-?\d+/i);
    assert.doesNotMatch(markup,/data-q="(nature-|gate|mark|place-|pin-)/);
    for(const [name,rarity,hint] of Object.values(book).slice(i*8,i*8+8)){
      assert.ok([1,2,3].includes(rarity) && text.includes(name) && text.includes(hint));
    }
  }
});

import { struckWood } from '../scripts/wonders/storm.js';
import { dragonAction, stage, advanceDragons, dragonState } from '../scripts/wonders/dragon.js';
test('only exposed natural timber changes on an eligible strike, ore and letters match both maps',()=>{
  const spot={x:20,z:43};
  const strike=(read,allowed,r)=>struckWood(spot,read,()=>allowed,()=>r);
  assert.deepEqual(strike(naturalBlockId,true,.64),{...spot,y:14,blockId:52});
  assert.equal(strike(naturalBlockId,false,.1),null);
  assert.equal(strike(naturalBlockId,true,.65),null);
  assert.equal(strike((x,y,z)=>y===26?3:naturalBlockId(x,y,z),true,.3),null);
  assert.equal(naturalBlockId(44,10,-70),51);
  for(const [x,z] of [[44,-70],[-27,-11],[47,13],[-61,-15],[68,-11],[5,73]]){
    assert.deepEqual(build(x,z).wonders,at(x,z));
  }
  const lucky=at(44,-70).find(p=>p.kind==='luck');
  assert.ok(intact(lucky,naturalBlockId));
  assert.ok(!intact(lucky,()=>0));
});
test('airborne supplies cannot be taken early, moon rabbits and stag do not appear by day',()=>{
  const q=new QuestWorld({clock:{dayCount:1,timeOfDay:.19},persist:()=>true,read:naturalBlockId});
  const msg={kind:'air',x:47,z:13};
  q.sites=at;
  q.actors=new Map([['A',{x:47,y:15.25,z:13,alive:true}]]);
  const frame=(kind,t,phase)=>{
    const parts=[];
    drawScene((...v)=>parts.push(v),{kind},t,{timeOfDay:phase});
    return parts;
  };
  const falling=frame('air',2,.19),landed=frame('air',2,.28);
  assert.ok(falling.length>landed.length && falling[0][1]>landed[0][1]+10);
  assert.equal(collect(q,'A',msg),'not_ready');
  q.clock.timeOfDay=.23;
  assert.equal(collect(q,'A',msg),'');
  assert.equal(q.record('A').finds.air,'云邮包');
  for(const kind of ['deer','moon']){
    assert.notDeepEqual(frame(kind,0,.71),frame(kind,.5,.71));
    for(const dayCount of [1,2,3,6]) for(const timeOfDay of [.2,.6,.92]){
      assert.equal(available({kind},{dayCount,timeOfDay}),timeOfDay>=.6 && (kind==='deer'||dayCount%3===0));
    }
  }
});
test('one egg per owner, safe reversible nest, timed growth, hiding, dismount on death and reload',()=>{
  let saved;
  const q=new QuestWorld({clock:{},persist:data=>saved=data,read:naturalBlockId});
  const a={alive:true,x:27,y:13.25,z:-12,id:'a'};
  q.actors=new Map([['A',a],['B',{...a,id:'b'}]]);
  const point={x:27,y:12,z:-14};
  const set={op:'set',point};
  assert.equal(dragonAction(q,'A',set,1000),'not_ready');
  for(const k of ['A','B']) q.edit(k,{finds:{egg:'金斑龙蛋'}});
  assert.ok(dragonAction(q,'A',{op:'set',point:{...point,x:100}},1000));
  assert.ok(dragonAction(q,'A',{op:'set',point:{...point,y:11}},1000));
  assert.equal(dragonAction(q,'A',set,1000),'');
  assert.ok(dragonAction(q,'B',set,1000));
  assert.equal(dragonAction(q,'A',{op:'take'},2000),'');
  assert.equal(stage(q.record('A'),3000),'carry');
  assert.equal(dragonAction(q,'A',set,3000),'');
  q.read=()=>3;
  advanceDragons(q,4999);
  assert.equal(stage(q.record('A'),5000),'carry');
  q.read=naturalBlockId;
  assert.equal(dragonAction(q,'A',set,5000),'');
  assert.equal(stage(q.record('A'),34999),'nest');
  advanceDragons(q,35000);
  assert.equal(stage(q.record('A'),35000),'young');
  assert.equal(q.record('A').finds.dragon,'幼龙伙伴');
  assert.equal(dragonAction(q,'A',{op:'ride'},94999),'not_ready');
  assert.equal(dragonAction(q,'A',{op:'ride'},95000),'');
  assert.deepEqual(dragonState(q,'B',95000).creatures,[{id:'a',large:true,ride:true}]);
  a.hidden=true;
  assert.equal(dragonState(q,'B',95000).creatures,undefined);
  a.alive=false;
  advanceDragons(q,96000);
  assert.equal(dragonState(q,'A',96000).companion.ride,false);
  const fresh=new QuestWorld({clock:{},data:saved});
  assert.equal(dragonState(fresh,'A',97000).companion.state,'adult');
  assert.equal(dragonState(fresh,'B',97000).companion.state,'carry');
});

import { readLetters, canFind, unobstructed, letters } from '../scripts/wonders/rules.js';
import { NatureJournal } from '../scripts/natureJournal.js';
import { Scene, Vector3 } from 'three';
import { WonderField } from '../scripts/wonders/field.js';

function personalWorld() {
  const q=new QuestWorld({clock:{dayCount:1,timeOfDay:.29},persist:()=>true,read:naturalBlockId});
  q.actors=new Map([['A',{x:27,y:13.25,z:-12,alive:true}]]);
  q.sites=at;
  return q;
}
test('a meadow and its active butterflies enter one receipt even during a sprint',()=>{
  for(const phase of ['rain','clear']) for(const speed of [5,7.5,10]){
    const q=personalWorld(),position=new Vector3();
    q.sky=()=>({phase});
    const world={children:[{loaded:true,position:{x:0,z:64},wonders:at(19,78),
      getBlock:(x,y,z)=>({id:q.read(x,y,z+64)})}],getBlock:(...pos)=>({id:q.read(...pos)})};
    const panel={scene:new Scene(),state:{},dayNight:q.clock,world,mpClient:{},player:{position},
      submit(action,msg){
        assert.equal(q.command('A',{action,...msg}),'');
        this.state=q.snapshot('A');
      }};
    const field=new WonderField(panel);
    for(let frame=0;frame<60*8/speed;frame++){
      const z=74+speed*frame/60;
      position.set(19,z>=78.5?14.25:13.25,z);
      Object.assign(q.actors.get('A'),position);
      field.update(1/60,true,q.sky());
    }
    assert.equal(q.revision,1);
    assert.equal(q.record('A').finds.bloom,'百花笺');
    assert.equal(!!q.record('A').finds.wings,phase==='clear');
  }
});
test('legacy bottle, different letters, repeated pickups and special chests use individual discovery status',()=>{
  const q=personalWorld();
  q.edit('A',{finds:{bottle:letters[0]}});
  for(const [x,z] of [[-498,231],[-509,485],[-499,-73]]){
    const p=at(x,z).find(s=>s.kind==='bottle');
    Object.assign(q.actors.get('A'),{x,z,y:p.y+2.25});
    assert.equal(!!canFind(p,q.record('A').finds.bottle),p.note!==0);
    assert.equal(collect(q,'A',p),'');
  }
  assert.equal(q.revision,3);
  assert.deepEqual(readLetters(q.record('A').finds),letters);
  const markup=pages({state:q.snapshot('A'),wildPage:3},()=>'', '');
  for(const note of letters) assert.ok(markup.includes(note));
  const rare=at(-80,60).find(p=>p.kind==='bow');
  assert.ok(canFind(rare,'彩虹石'));
  assert.ok(!canFind(rare,'七彩宝匣'));
});
test('a solid wall blocks contact, a dug pit and decorative wood never grant stamps',()=>{
  const q=personalWorld(),fox=at(27,-14).find(p=>p.kind==='fox');
  q.read=(x,y,z)=>z===-13 && [12,13].includes(y)?3:naturalBlockId(x,y,z);
  assert.equal(unobstructed(fox,q.actors.get('A'),q.read),false);
  assert.equal(collect(q,'A',fox),'not_ready');
  q.read=naturalBlockId;
  assert.equal(collect(q,'A',fox),'');
  q.read=(x,y,z)=>y===12&&z===-14?52:naturalBlockId(x,y,z);
  const msg={x:27,y:12,z:-14,kind:'thunder'};
  assert.equal(collect(q,'A',msg),'not_ready');
  q.wasStruck=()=>true;
  assert.equal(collect(q,'A',msg),'');
  q.actors.set('A',{alive:true,x:44,y:11.25,z:-70});
  q.read=()=>0;
  assert.equal(collect(q,'A',{x:44,z:-70,kind:'luck'}),'not_ready');
  q.minedLucky('A',true);
  assert.equal(q.record('A').finds.luck,'好运金币');
});
test('failed hatching backs off and presents retry and take without losing the egg',()=>{
  for(const op of ['retry','take','automatic']){
    const q=personalWorld(),start=Date.now()-31000;
    q.edit('A',{finds:{egg:'金斑龙蛋'}});
    assert.equal(dragonAction(q,'A',{op:'set',point:{x:27,y:12,z:-14}},start),'');
    let writes=0;
    q.persist=()=>{writes++;return false};
    for(let i=0;i<120;i++) advanceDragons(q,start+31000+i*16);
    assert.equal(writes,1);
    assert.ok(q.snapshot('A').companion.saveFailed);
    assert.match(pages({state:q.snapshot('A'),wildPage:3},(_,name)=>name,''),/重试保存.*收回蛋/);
    q.persist=()=>true;
    if(op==='automatic')advanceDragons(q,start+37000);
    else assert.equal(dragonAction(q,'A',{op},start+34000),'');
    assert.equal(q.snapshot('A').companion.state,op==='take'?'carry':'young');
    assert.equal(q.snapshot('A').companion.saveFailed,false);
  }
});
test('scenery merges the original local entries and the cloud record without an overwrite',()=>{
  const q=personalWorld(),n=new NatureJournal();
  n.seen.add('peach');
  assert.deepEqual(n.merge(['pine']),['peach']);
  assert.ok(n.seen.has('pine'));
  for(const ids of [['pine'],['peach','bad'],['pine']])assert.equal(q.command('A',{action:'nature',ids}),'');
  assert.deepEqual(q.snapshot('A').scenery,['peach','pine']);
  assert.deepEqual(n.merge(q.snapshot('A').scenery),[]);
  assert.equal(q.snapshot('B').scenery,undefined);
});
