import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { action, advance, createGame } from '../scripts/server/arcadeGame.js';
import { botTick } from '../scripts/sky/bots.js';
import { trainingEvent, trainingHint } from '../scripts/sky/training.js';

function game(practice='solo',difficulty='easy'){
  const humans=Array.from({length:practice==='duo'?2:1},(_,i)=>({id:'p'+i,team:'red',role:'steve'}));
  return createGame({mode:'bed',id:'lesson',practice,difficulty,size:practice==='solo'?1:2,variant:'classic'},humans);
}

test('tutorial follows successful pickup, purchase and bridge events, keeps progress across shortages and reconnects',()=>{
  const m=game(), p=m.players[0], hint=()=>trainingHint(m,p);
  const iron={kind:'iron',id:p.id}, buy={type:'buy',item:'cloud'}, bridge={type:'bridge'};
  assert.equal(p.bag.cloud,16);
  assert.equal(hint().step,'mine');
  assert.equal(hint().seconds,60);
  assert.equal(trainingHint(m,p,Math.atan2(p.x+25,p.z-4)).arrow,'↑');
  for(const event of [buy,bridge,{kind:'gold',id:p.id},{...iron,id:'someone-else'}])trainingEvent(m,p,event);
  assert.equal(p.training,undefined);
  for(let n=1;n<=4;n++){
    p.bag.iron++;
    trainingEvent(m,p,iron);
    assert.equal(p.training.mined,n);
  }
  assert.equal(hint().step,'shop');
  p.bag.iron-=3;
  assert.match(hint().text,/还差 3 铁/);
  p.bag.iron+=3;
  assert.equal(hint().step,'shop');
  trainingEvent(m,p,bridge);
  assert.equal(hint().step,'shop');
  p.bag.iron-=4;
  p.bag.cloud+=16;
  trainingEvent(m,p,buy);
  const view=JSON.parse(JSON.stringify({...m,me:p}));
  assert.equal(trainingHint(view).step,'bridge');
  view.me.bag.cloud=0;
  assert.match(trainingHint(view).text,/还差 4 铁/);
  trainingEvent(m,p,bridge);
  assert.ok(hint().done);
  assert.equal(p.bag.cloud,32);
  assert.equal(p.bag.iron,0);
  for(const other of [game(undefined,'normal'),game(undefined,'hard'),{...m,practice:null},{...m,mode:'journey'}]){
    assert.equal(trainingHint(other,p),null);
  }
  assert.equal(trainingHint(m,m.players[1]),null);
});

for(const practice of ['solo','ally','duo']){
  test('easy opening holds the line for 60s then raids a stationary team by 90s · '+practice,t=>{
    const m=game(practice), inputs=new Map();
    while(m.time<59950){
      advance(m,inputs);
      for(const p of m.players.filter(q=>q.bot))assert.ok(p.x*(p.team==='red'?-1:1)>=-1e-6);
    }
    assert.equal(trainingHint(m,m.players[0]).seconds,1);
    assert.ok(m.teams.red.bed && m.teams.blue.bed);
    advance(m,inputs);
    assert.equal(m.time,60000);
    assert.equal(trainingHint(m,m.players[0]).seconds,0);
    assert.ok(m.teams.red.bed && m.teams.blue.bed);
    while(m.time<90000 && !m.result && m.players.every(p=>p.team!=='blue'||p.x>=-19.5))advance(m,inputs);
    assert.ok(m.players.some(p=>p.team==='blue' && p.x< -19.5));
    t.diagnostic('arrival '+m.time+' ms');
  });
}

function command(m){
  const inputs=new Map();
  botTick(m,inputs,(p,cmd)=>action(m,p,{...cmd,seq:p.seq+1}));
  return inputs.get(m.players[1].id);
}

test('opening allows self-defense but forbids attacking across the line until the 60s decision',()=>{
  for(const [x,time,allowed] of [[3,59950,true],[-1,59950,false],[-1,60000,true]]){
    const m=game(),[q,p]=m.players;
    Object.assign(p,{x:1,z:0});
    Object.assign(q,{x,z:0});
    m.time=time;
    assert.equal(!!command(m).attack,allowed);
  }
});

function duel(lane=-2){
  const m=game(),[q,p]=m.players;
  m.time=80000;
  m.duelAt=60000;
  m.teams.red.bed=m.teams.blue.bed=false;
  Object.assign(p,{x:-29,z:-1});
  Object.assign(q,{x:29,z:-1,veilUntil:300000});
  for(let x=7;x<20;x++)for(const side of [-1,1])m.blocks[(side*x)+',0,'+lane]='cloud';
  return m;
}

for(const lane of [-2,-1,3,4]){
  test('mutual break patrol searches both bases without tracking an invisible player · '+lane,t=>{
    const m=duel(lane), [,p]=m.players, inputs=new Map();
    p.bag.cloud=0;
    let left, center, blue, red;
    while(!red && m.time-m.duelAt<120000 && !m.result){
      advance(m,inputs);
      if(p.x>-19.5)left??=m.time-m.duelAt;
      if(Math.abs(p.x)<6)center??=m.time-m.duelAt;
      if(p.x>19.5)blue??=m.time-m.duelAt;
      if(blue && p.x< -19.5)red=m.time-m.duelAt;
    }
    assert.ok(left<=45000 && center && blue && red<=120000);
    assert.equal(p.bag.cloud,0);
    assert.equal(p.deaths,0);
    assert.equal(p.kills,0);
    t.diagnostic(JSON.stringify({left,center,blue,red}));
  });
}

test('the later of second bed loss and hostile damage determines the first search decision',()=>{
  for(const [duelAt,lastClashAt] of [[60050,55000],[54000,60050]]){
    const m=duel(),[,p]=m.players;
    Object.assign(m,{duelAt,lastClashAt});
    command(m);
    assert.equal(p.ai.search,undefined);
    m.time=p.ai.next;
    m.paused=true;
    assert.equal(command(m),undefined);
    assert.equal(p.ai.search,undefined);
    m.paused=false;
    command(m);
    assert.equal(p.ai.search.since,60050);
  }
});

test('blocked patrol retries, follows a repaired path and never grants itself blocks',()=>{
  const m=duel(), [,p]=m.players;
  p.bag.cloud=0;
  delete m.blocks['-17,0,-2'];
  assert.equal(command(m).forward,0);
  assert.match(p.ai.blocked,/不足/);
  assert.match(m.news.text,/重新寻路/);
  assert.ok(p.ai.next<=m.time+5000);
  m.blocks['-17,0,-2']='cloud';
  m.time=p.ai.next;
  assert.ok(command(m).forward>0);
  assert.equal(p.bag.cloud,0);
});

test('patrol repairs a severed bridge at the ordinary block cost',()=>{
  const m=duel(), [,p]=m.players, inputs=new Map();
  delete m.blocks['-17,0,-2'];
  p.bag.cloud=1;
  while(!m.blocks['-17,0,-2'] && m.time<95000)advance(m,inputs);
  assert.equal(m.blocks['-17,0,-2'],'cloud');
  assert.equal(p.bag.cloud,0);
});

test('unseen opponents do not change the route during a search',()=>{
  const missing=duel();
  missing.players[0].online=false;
  const expected=command(missing);
  const hidden=duel(), behind=duel();
  for(const axis of ['x','y','z'])Object.defineProperty(hidden.players[0],axis,{get(){throw Error('private');}});
  assert.deepEqual(command(hidden),expected);
  const [q,p]=behind.players;
  Object.assign(q,{veilUntil:0,x:p.x,z:p.z+1});
  p.yaw=0;
  assert.deepEqual(command(behind),expected);
});

test('a stranded search switches targets every 10s and resupplies at a reachable home shop',()=>{
  const m=duel(), [,p]=m.players, inputs=new Map();
  p.bag.cloud=0;
  m.blocks={};
  command(m);
  assert.equal(p.ai.search.step,0);
  m.time+=10000;
  command(m);
  assert.equal(p.ai.search.step,1);
  const home=duel(), [hidden,bot]=home.players;
  Object.assign(bot,{x:29,z:-1});
  Object.assign(hidden,{x:-29,z:-1});
  bot.bag.cloud=0;
  home.blocks={};
  while(!bot.bag.cloud && home.time<95000)advance(home,inputs);
  assert.ok(bot.bag.cloud && bot.bag.iron>0);
  assert.ok(Math.hypot(bot.x-26,bot.z+4)<1);
  while(!Object.keys(home.blocks).length && home.time<100000)advance(home,inputs);
  assert.ok(Object.keys(home.blocks).length>0);
});

test('only a server mine drop counts, even if accepted actions contain pickup fields',()=>{
  const m=game(),[p]=m.players;
  for(let seq=1;seq<=4;seq++)assert.ok(action(m,p,{type:'edge',seq,id:p.id,kind:'iron'}).ok);
  assert.equal(p.training,undefined);
  assert.equal(p.bag.iron,0);
  assert.equal(trainingHint(m,p).step,'mine');
});

test('idle patrol changes target on the exact 10 s tick between regular decisions',()=>{
  const m=duel(),[,p]=m.players,inputs=new Map();
  p.bag.cloud=0;
  m.time=85000;
  const update=()=>botTick(m,inputs,()=>({ok:false}));
  update();
  const due=p.ai.search.until,step=p.ai.search.step;
  assert.equal(due,m.time+10000);
  for(m.time+=50;m.time<due;m.time+=50){update();assert.equal(p.ai.search.step,step);}
  update();
  assert.notEqual(p.ai.search.step,step);
});
