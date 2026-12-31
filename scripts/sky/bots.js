// A bot owns only its serializable controller. It sends ordinary movement
// inputs and requests; damage, mining, purchases and building stay in the
// same authoritative simulation as the human seats.
import { mapFor } from './maps.js';
import { flagSite, publicBeacon } from './beacon.js';
import { BASES, ground, reserved, solid } from './board.js';
import { coord, dist, eye, facing, lineOfSight } from '../arcade/motion.js';
import { quote } from './economy.js';
import { OPENING_MS } from './training.js';
import { invalidateOrders } from './tactics.js';

const INTERVAL = { easy: 800, normal: 450, hard: 250 };
const round = Math.round;
const gap = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const lookAt = (p,t) => ({
  yaw:Math.atan2(p.x-t.x,p.z-t.z),
  pitch:Math.atan2(t.y-eye(p).y,gap(p,t)),
});
const living = p => !p.left && !p.out && !p.eliminated && !p.respawnAt && p.online && p.hp>0;
const stationary = p => ({yaw:p.yaw,pitch:0,forward:0,side:0});
const cardinals = [[1,0],[-1,0],[0,1],[0,-1]];

// The board and its placed blocks are public. Search walkable ground, cheap
// repairs, new bridges and breakable obstructions. Integer priorities keep
// routes deterministic on ties and are bounded by the 69 × 49 board.
function route(m,p,goal,lane,terrain,half,conserve=false) {
  const {bounds}=mapFor(m);
  const start={x:round(p.x),z:round(p.z),cost:0};
  const cost=new Map(), key=(x,z)=>x*64+z;
  cost.set(key(start.x,start.z),0);
  const buckets=[[start]];
  for(let i=0;i<buckets.length;i++){
    const queue=buckets[i];
    if(!queue)continue;
    for(const prev of queue) {
      if(prev.cost!==cost.get(key(prev.x,prev.z)))continue;
      if(prev.x===goal.x && prev.z===goal.z){
        const path=[];
        for(let at=prev;at.prev;at=at.prev)path.push(at);
        return path.reverse();
      }
      for(const [dx,dz] of cardinals){
        const x=prev.x+dx,z=prev.z+dz,k=key(x,z);
        if(half && half*x<Math.min(0,half*start.x))continue;
        if(Math.abs(x)>bounds.x||Math.abs(z)>bounds.z||cost.get(k)<=prev.cost+(conserve?0:2))continue;
        const build=!terrain(x,0,z);
        if(build&&(!p.bag.cloud||reserved({x,y:0,z},m)))continue;
        const foot=terrain(x,1,z),head=terrain(x,2,z);
        if(foot==='bed'||foot==='tower'||head==='tower')continue;
        const mine=head?2:foot?1:0;
        // A rally must not tunnel through the caller's own defences.
        if(p.order&&mine&&ground(x,z,m)===p.team)continue;
        // Short on blocks: exhaust all open ground at the current cost
        // before spending the next block. Keep the ordinary fast search
        // for combat and every route which fits the bag.
        const weight=conserve ? prev.cost+Number(build)
          :prev.cost+2+(build?4+Math.min(3,Math.abs(lane-z)):0)+(mine?14:0);
        if((conserve&&weight>p.bag.cloud)||cost.get(k)<=weight)continue;
        cost.set(k,weight);
        const priority=conserve ? weight : weight+2*(Math.abs(goal.x-x)+Math.abs(goal.z-z));
        (buckets[priority]??=[]).push({x,z,prev,cost:weight,build,mine});
      }
    }
  }
  return [];
}

function advanceTo(p,t){
  return {...stationary(p),yaw:Math.atan2(p.x-t.x,p.z-t.z),to:{x:t.x,z:t.z}};
}

// Steering may finish the already chosen segment between decisions. It
// neither tracks a moving opponent nor changes target at the host tick rate.
function steer(p,command){
  const {to,...input}=command;
  if(to){
    const remaining=(p.x-to.x)*Math.sin(input.yaw)+(p.z-to.z)*Math.cos(input.yaw);
    input.forward=Math.max(0,Math.min(1,remaining/.275));
  }
  return input;
}

function navigate(m,p,ai,goal,terrain,send,half,path=route(m,p,goal,ai.lane,terrain,half)){
  const idle=stationary(p);
  const first=path[0];
  delete ai.blocked;
  if(!first){
    if(round(p.x)===goal.x && round(p.z)===goal.z)return advanceTo(p,goal);
    // A newly severed crossing can exhaust the last blocks. Replenish
    // instead of walking into the void if there is still a route home.
    ai.blocked=p.bag.cloud?'道路不通，正在重新寻路':'桥路中断，云块不足';
    if(!p.bag.cloud&&!p.order)ai.task='mine';
    return idle;
  }
  if(first.mine) return {...idle,...lookAt(p,{x:first.x,y:first.mine,z:first.z}),dig:true};
  const dx=first.x-first.prev.x,dz=first.z-first.prev.z;
  if(first.build){
    const aim={...idle,yaw:Math.atan2(-dx,-dz),pitch:.1};
    if(!p.grounded||Math.abs(p.yaw-aim.yaw)>.01||Math.abs(p.pitch-aim.pitch)>.01
       ||m.time<(ai.buildAfter||0))return aim;
    let n=0;
    while(n<Math.min(4,p.bag.cloud) && path[n]?.build && !path[n].mine &&
      path[n].x===first.x+n*dx && path[n].z===first.z+n*dz)n++;
    const {start}=facing(p,terrain,n);
    if(!start||start.y!==0||start.x!==first.x||start.z!==first.z)return aim;
    if(!send({type:'place',item:'cloud',origin:coord(start),n}).ok)return aim;
    ai.buildAfter=m.time+750;
    return advanceTo(p,path[n-1]);
  }
  let end=first;
  for(const step of path.slice(1,5)){
    if(step.build||step.mine||step.x!==end.x+dx||step.z!==end.z+dz)break;
    end=step;
  }
  return advanceTo(p,end);
}

// Check actual crossings, not just distance. Prefer a complete route with
// the current bag. A partially funded route is still a useful bridge job
// when neither island is yet reachable with the available supplies.
function diamondRoute(m,p,ai,terrain,half){
  const mines=mapFor(m).mines.filter(t=>t.kind==='diamond').sort((a,b)=>gap(p,a)-gap(p,b));
  let partial;
  for(const goal of mines){
    if(round(p.x)===goal.x&&round(p.z)===goal.z)return {goal,path:[]};
    const path=route(m,p,goal,ai.lane,terrain,half);
    if(!path.length)continue;
    if(path.filter(t=>t.build).length<=p.bag.cloud)return {goal,path};
    const detour=route(m,p,goal,ai.lane,terrain,half,true);
    if(detour.length)return {goal,path:detour};
    partial??={goal,path,partial:true};
  }
  return partial;
}

function shopping(m,p,ai,send){
  const buy=item=>quote(m,p,item,BASES[p.team].shop).ok&&send({type:'buy',item}).ok;
  if(p.bag.cloud<ai.stock&&buy('cloud'))return;
  if(p.bag.diamond&&(buy('sharp')||buy('ironArmor')||buy('alarm')))return;
  if(m.difficulty==='hard'){
    if(p.bag.gold>=14&&!p.bow&&buy('bow'))return;
    if(p.bow&&!p.bag.arrow&&buy('arrow'))return;
    if(!p.bag.tnt&&buy('tnt'))return;
  }
  if(buy('sword'))return;
  ai.task=!ai.wrapped?'wrap':!ai.upgraded?'diamonds':'raid';
}

function objective(m,p,ai,home,bed,send){
  const near=t=>gap(p,t)<.6;
  if(ai.task==='mine'){
    const mine={x:home.x+(ai.wing?-Math.sign(home.x):0),z:4};
    if(!near(mine))return mine;
    const required=Math.ceil((ai.stock-p.bag.cloud)/16)*4;
    if(p.bag.iron<required)return;
    // Let the support seat save two more gold for ammunition when a
    // mature generator has already yielded enough for a bow.
    if(m.difficulty==='hard'&&!ai.wing&&!p.bow&&p.bag.gold>=12&&p.bag.gold<14){
      ai.stockpileBy??=m.time+12500;
      if(m.time<ai.stockpileBy)return;
    }
    ai.task='shop';
  }
  if(ai.task==='shop'){
    if(!near(home.shop))return home.shop;
    shopping(m,p,ai,send);
    return;
  }
  if(ai.task==='wrap'){
    const site={x:home.x-Math.sign(home.x),z:0};
    if(!near(site))return site;
    // One teammate builds while the other heads for mid. A rejected wrap
    // costs nothing and may mean a human has already built this layer.
    if(m.teams[p.team].bed)send({type:'wrap',item:'cloud'});
    ai.wrapped=true;
    ai.task=ai.upgraded?'raid':'diamonds';
  }
  if(ai.task==='diamonds'){
    const vein=mapFor(m).mines.find(site=>site.id===(p.team==='blue'?'north':'south'));
    if(!near(vein))return vein;
    const two=m.variant==='classic'&&m.size===1;
    ai.waitUntil??=m.time+22000;
    if(p.bag.diamond<(two?2:1)&&m.time<ai.waitUntil)return;
    delete ai.waitUntil;
    ai.upgraded=true;
    ai.task='mine';
    return home.shop;
  }
  return bed;
}

function dig(m,p,ai,where,terrain,send) {
  const cmd={...stationary(p),...lookAt(p,where),dig:true};
  const hit=facing({...p,...cmd},terrain).target;
  if(!hit||hit.t>3||dist(p,hit.hit)>3||hit.type==='island')return null;
  if(hit.type!=='bed'&&p.bag.tnt&&m.difficulty==='hard'&&
     Math.abs(cmd.yaw-p.yaw)<.02&&Math.abs(cmd.pitch-p.pitch)<.02){
    if(send({type:'use',item:'tnt'}).ok)ai.blastUntil=m.time+2500;
  }
  return cmd;
}

// Both beds are gone. Alternate public bridge approaches and bases;
// neither controller state nor search destinations store enemy positions.
function patrol(m,p,ai,since,go,send){
  if(ai.search?.since!==since){
    ai.search={since,side:Math.sign(p.x)||Math.sign(BASES[p.team].x),step:0,until:m.time+10000};
  }
  const scan=ai.search;
  const stops=[{x:0,z:ai.lane},{x:-BASES.blue.x*scan.side,z:-1},{x:0,z:-ai.lane},{x:BASES.blue.x*scan.side,z:1}];
  if(m.time>=scan.until || gap(p,stops[scan.step])<.6){
    scan.step=(scan.step+1)%stops.length;
    scan.until=m.time+10000;
  }
  const goal=stops[scan.step];
  // Try an intact detour first, even without blocks. If stranded, retry
  // the public routes on every decision while trying to resupply at home.
  if(!p.bag.cloud && scan.resupply){
    const home=BASES[p.team];
    const supply=objective(m,p,ai,home,goal,send);
    if(!supply)return stationary(p);
    const move=go(supply);
    if(!ai.blocked)return move;
  }
  const move=go(goal);
  scan.resupply=!!ai.blocked&&!p.bag.cloud;
  return move;
}

function decide(m,p,ai,terrain,send){
  const hard=m.difficulty==='hard', easy=m.difficulty==='easy';
  const other=p.team==='blue'?'red':'blue', home=BASES[p.team], enemy=BASES[other];
  const bed=enemy.beds[0], approach={x:bed.x-2*Math.sign(bed.x),z:0};
  const half=easy && m.time<OPENING_MS ? Math.sign(home.x) : 0;
  const go=(t,path)=>navigate(m,p,ai,t,terrain,send,half,path);
  const order=p.order, item=order?.item;
  const returning=item==='home'||item==='enemy';
  const guard={x:home.x,z:-1};
  const duel=!m.teams.red.bed && !m.teams.blue.bed;
  const since=Math.max(m.duelAt||0,m.lastClashAt||0);
  const searching=duel && !half && m.time-since>=20000;
  const idle=stationary(p);
  const foes=m.players.filter(q=>q.team!==p.team && living(q) && !(q.veilUntil>m.time)
    && (!half || half*q.x>=0)
    && dist(p,q)<(p.blindUntil>m.time?4:32) && lineOfSight(p,q,terrain)
    && (!duel || (p.x-q.x)*Math.sin(p.yaw)+(p.z-q.z)*Math.cos(p.yaw)>=-1e-6))
    .sort((a,b)=>dist(p,a)-dist(p,b));
  const target=foes[0], distance=target?dist(p,target):Infinity;
  const here=ground(p.x,p.z,m);
  const chase=q=>{
    const move=go({x:round(q.x),z:round(q.z)});
    if(move.to&&gap(move.to,q)<1.25){
      move.to.x+=Math.sin(move.yaw)*1.2;
      move.to.z+=Math.cos(move.yaw)*1.2;
    }
    return move;
  };
  // Safety responses are temporary. Reassess on every normal decision
  // while the original order is alive, without restarting its timer.
  if(order){
    if(!p.grounded||p.y<.45){
      order.text='先稳住脚下，稍后再去';
      return idle;
    }
    order.text='正在交战，暂时过不去';
  }
  if(distance<.15)return go({x:round(p.x),z:round(p.z)+(p.team==='red'?1:-1)});
  if(distance<=3){
    return {...idle,...lookAt(p,{x:target.x,y:target.y+.9,z:target.z}),attack:true};
  }
  if(hard&&distance<22&&p.bow&&p.bag.arrow){
    return {...idle,...lookAt(p,{x:target.x,y:target.y+.85,z:target.z}),attack:true,bow:true};
  }
  if(hard&&target&&distance<12&&here){
    // Scout an occupied approach before committing to a flank.
    ai.lane=mapFor(m).id==='palace'?(target.z<0?3:-3):mapFor(m).lanes[+(target.z<0)];
    if(here===p.team&&!ground(target.x,target.z,m)&&distance<6){
      for(const step of [2,1]){
        const x=round(p.x+step*(target.x-p.x)/distance);
        const z=round(p.z+step*(target.z-p.z)/distance);
        if(ground(x,z,m)||!terrain(x,0,z))continue;
        const cut=dig(m,p,ai,{x,y:0,z},terrain,send);
        if(cut)return cut;
      }
    }
  }
  if((!easy||order)&&m.teams[p.team].bed) {
    const intruder=foes.find(q=>ground(q.x,q.z,m)===p.team);
    const alarm=m.news?.team===p.team&&m.time-m.news.at<5000;
    if((intruder||alarm)&&(returning||!ai.wing||gap(p,home)<16)){
      const move=intruder?chase(intruder):go(guard);
      if(order)order.text=ai.blocked||(returning?'收到，我回防':'正在回防，稍后再去');
      return move;
    }
  }
  if(m.time>=720000){
    const move=go(mapFor(m).storm);
    if(order)order.text=ai.blocked||(item==='center'?'收到，去中岛':'正在缩圈，先回中岛');
    return move;
  }
  if(order){
    const follow=(goal,text,path)=>{
      const move=go(goal,path);
      order.text=ai.blocked||text;
      return move;
    };
    if(returning){
      if(m.teams[p.team].bed)return follow(guard,'收到，我回防');
      order.text='床已破，无法守床';
    }else if(item==='help'){
      const ally=m.players.find(q=>q.id===order.caller);
      if(half&&half*ally.x<0)order.text='开局保护，暂时过不去';
      else return follow({x:round(ally.x),z:round(ally.z)},'收到，我来支援');
    }else if(item==='attack'){
      if(half)return follow({x:mapFor(m).midEdge*half,z:ai.lane},'开局保护，先到中岛');
      if(ai.blastUntil>m.time)return follow({x:approach.x,z:-4},'正躲避爆炸，稍后进攻');
      if(m.teams[other].bed&&dist(p,bed)<2.95){
        const command=dig(m,p,ai,bed,terrain,send);
        if(command){order.text='收到，我来拆床';return command;}
      }
      return follow(approach,'收到，我去进攻');
    }else if(item==='diamond'){
      const dest=diamondRoute(m,p,ai,terrain,half);
      if(dest){
        const name=dest.goal.id==='north'?'北钻岛':'南钻岛';
        return follow(dest.goal,dest.partial?'云块不足，先往'+name+'铺桥':'收到，我去'+name,dest.path);
      }
      order.text=p.bag.cloud?'钻岛暂时无法到达':'桥路中断，云块不足';
    }else{
      const site=mapFor(m).mines.find(t=>t.id===item);
      if(site)return follow(site,'收到，我去'+(item==='center'?'中岛':item==='north'?'北钻岛':'南钻岛'));
    }
  }
  if(searching){
    if(target){
      const move=chase(target);
      if(!ai.blocked)return move;
    }
    return patrol(m,p,ai,since,go,send);
  }
  if(distance<7&&here &&here===ground(target.x,target.z,m)){
    return chase(target);
  }
  if(!half&&m.teams[other].bed&&dist(p,bed)<2.95){
    if(ai.blastUntil>m.time)return go({x:approach.x,z:-4});
    const command=dig(m,p,ai,bed,terrain,send);
    if(command)return command;
  }
  if(!m.teams[other].bed){
    if(target)return chase(target);
    if(!half&&here===other)return go(enemy.spawns[Math.floor(m.time/3500)%2]);
  }
  // A nearby miner can divert to the public flag. Keep one raider on
  // course in doubles, and never interrupt a duel, a siege or the lesson.
  const flag=publicBeacon(m);
  if(flag&&!flag.wonAt&&!easy&&!ai.wing&&m.teams[p.team].bed&&m.teams[other].bed&&
      here!==other&&ai.task!=='mine'&&ai.task!=='shop'){
    const site=flagSite(m);
    if(gap(p,site)<=23 && (p.bag.cloud>=8 || here===site.id)){
      const move=go(site);
      if(!ai.blocked)return move;
    }
  }
  // Gather and build normally during the opening, then hold this side
  // of mid. Skipping the tutorial never changes the simulation clock.
  const goal=objective(m,p,ai,home,half?{x:mapFor(m).midEdge*half,z:ai.lane}:approach,send);
  return goal?go(goal):idle;
}

function controller(m,p){
  const wing=m.players.filter(q=>q.team===p.team).indexOf(p)===1;
  const basic=m.difficulty==='easy'||wing||p.deaths>0;
  return {deaths:p.deaths,wing,lane:mapFor(m).lanes[+wing],next:0,task:'mine',
    wrapped:basic,upgraded:basic,stock:basic?32:48};
}

export function botTick(m,inputs,dispatch) {
  if(m.paused||m.result||m.mode!=='bed'||!m.practice)return;
  invalidateOrders(m);
  if(!m.teams.red.bed && !m.teams.blue.bed)m.duelAt??=m.time;
  const terrain=(x,y,z)=>solid(m,{x,y,z});
  for(const p of m.players){
    if(p.bot!==true)continue;
    if(!living(p)){inputs.delete(p.id);continue;}
    if(!p.ai||p.ai.deaths!==p.deaths)p.ai=controller(m,p);
    const ai=p.ai;
    const refresh=m.time>=ai.next;
    if(refresh){
      ai.next=m.time+(INTERVAL[m.difficulty]||INTERVAL.normal);
      delete ai.blocked;
      ai.command=decide(m,p,ai,terrain,cmd=>dispatch(p,cmd));
      // Wake exactly at a patrol deadline, even for an 800 ms decision cycle.
      if(ai.search?.until>m.time)ai.next=Math.min(ai.next,ai.search.until);
      if(!p.order && ai.search && ai.blocked && (!m.news || m.time-m.news.at>10000)){
        m.news={at:m.time,text:'桥路中断，电脑正在重新寻路'};
      }
    }
    const input=steer(p,ai.command);
    // A bridge can disappear between decisions. Never march along a stale
    // order into a missing tile; external shoves still use normal physics.
    if(p.order&&input.forward){
      const x=round(p.x-Math.sin(input.yaw)*input.forward*.275);
      const z=round(p.z-Math.cos(input.yaw)*input.forward*.275);
      if(!terrain(x,0,z)){
        input.forward=0;
        p.order.text='桥路中断，正在重新寻路';
      }
    }
    if(m.difficulty==='easy'&&!refresh)input.attack=false;
    inputs.set(p.id,input);
  }
}
