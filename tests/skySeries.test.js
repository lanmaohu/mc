import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame} from '../scripts/server/arcadeGame.js';
import {startSeries,finishRound,nextSeries,readySeries,seriesView,friendlyReport,resignSeries} from '../scripts/sky/series.js';
import {seriesPanel,seriesHud} from '../scripts/arcade/seriesPanel.js';
import {btn} from '../scripts/arcade/panels.js';

const start=(size=1)=>createGame({id:'first',size,mode:'bed',bestOf:3,variant:'magic',mapId:'ring',mapChoice:'random'},
  Array.from({length:size*2},(_,i)=>({id:'s'+i,name:i?'行者':'<b>甲</b>',team:i%2?'blue':'red',role:'wukong'})));

for(const size of [1,2])for(const [wins,score,winner] of [
  [['red','blue'],[2,0],'blue'],[['blue','red'],[0,2],'red'],
  [['red','red','red'],[2,1],'red'],[[null,'blue',null],[1,0],'red'],
  [['red','red',null],[1,1],null],[[null,null,null],[0,0],null]
]){
  test('B1 '+size+'v'+size+' by colour '+wins.map(w=>w||'draw').join(',')+' locks original squads and map',()=>{
    let m=start(size);
    for(const [i,colour] of wins.entries()){
      m.stage='play';
      assert.equal(m.mapId,'ring');assert.equal(m.players[0].team,i===1?'blue':'red');
      if(size===2)assert.equal(m.players[2].team,m.players[0].team);
      m.players[0].beds=1;m.players[1].kills=20;
      m.players[0].bag.iron=100;m.players[0].chest={iron:8};m.players[0].remaining=7;
      m.teams.red.chest={iron:5};m.teams.blue.upgrades.sharp=true;m.blocks.test='stone';
      const result=finishRound(m,{winner:colour,reason:'模拟胜负'});
      assert.throws(()=>finishRound(m,{winner:colour}));
      if(i===wins.length-1){
        assert.equal(result.winner,winner);assert.equal(result.draw,!winner);m.result=result;
        const mine=friendlyReport(m,m.players[0]),other=friendlyReport(m,m.players[1]);
        assert.deepEqual([mine.mine,mine.theirs],score);assert.equal(mine.mine,other.theirs);
        assert.equal(mine.mvp.length,1);assert.equal(mine.mvp[0].beds,wins.length);
        const view={...m,me:m.players[0],series:seriesView(m,m.players[0]),wait:15000};
        assert.match(seriesPanel(view,btn).body,/&lt;b&gt;/);
        assert.match(seriesHud(view,'0:01'),/局/);
        break;
      }
      assert.equal(result,null);
      assert.equal(m.series.wait,10000);
      assert.equal(readySeries(m,'missing'),false);
      for(const p of m.players){
        assert.equal(nextSeries(m,'no',2,createGame),undefined);
        assert.ok(readySeries(m,p.id));assert.equal(readySeries(m,p.id),false);
      }
      m=nextSeries(m,'game'+i,i,createGame);
      assert.equal(m.players[0].remaining,45000);assert.equal(m.players[0].bag.iron,0);
      assert.equal(m.players[0].chest?.iron||0,0);assert.equal(m.teams.red.chest?.iron||0,0);
      assert.deepEqual(m.teams.blue.upgrades,{});assert.deepEqual(m.blocks,{});
    }
  });
}

test('B1 MVP tiebreaks use all legs, tied opponents can both win MVP, forfeits never do',()=>{
  let m=start(2);m.stage='play';
  m.players[0].stats.damage=100;m.players[1].stats.damage=50;m.players[2].kills=2;m.players[3].kills=2;
  finishRound(m,{winner:'red'});
  assert.equal(readySeries(m,'s0'),true);
  m.paused=true;assert.equal(readySeries(m,'s1'),false);
  assert.equal(nextSeries(m,'no',1,createGame),undefined);
  m.series.wait=0;m.paused=false;
  m=nextSeries(m,'last',3,createGame);m.stage='play';
  const second=structuredClone(m);
  m.players[2].stats.damage=6;m.players[3].stats.damage=6;
  finishRound(m,{winner:'blue'});
  assert.deepEqual(m.series.mvp.map(p=>p.id),['s2','s3']);
  second.players[3].stats.damage=3;
  finishRound(second,{winner:'blue'});
  assert.deepEqual(second.series.mvp.map(p=>p.id),['s3']);
  const quit=start();quit.result=resignSeries(quit.players[0],true);
  assert.equal(friendlyReport(quit,quit.players[0]).mvp,undefined);
  assert.throws(()=>startSeries({...quit,practice:'solo'}));
});
