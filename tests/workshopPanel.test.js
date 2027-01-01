import test from 'node:test';
import assert from 'node:assert/strict';
import { lobbySheet } from '../scripts/arcade/panels.js';
import { Workshop, workshopSummary } from '../scripts/arcade/workshop.js';
import { DEFAULT_RULES } from '../scripts/sky/workshopRules.js';

test('only compatible lobbies show the workshop, even with no friends online',()=>{
  const a={mpClient:{accountGame:{}},available:true,page:'lobby',lobby:{id:'me',players:[],progress:{}}};
  assert.doesNotMatch(lobbySheet(a).body,/AI 创造工坊/);
  a.workshopAvailable=true;
  assert.match(lobbySheet(a).body,/data-k="workshop"[^>]*>AI 创造工坊/);
  assert.doesNotMatch(lobbySheet(a).body,/disabled/);
});

const patch = {bedMinute:5,firstChestSec:60,chestIntervalSec:60,towerDamage:16};
const custom = {...DEFAULT_RULES,...patch};
const saved = {id:'mine',name:'五分钟攻防',version:2,rules:custom,versions:[
  {version:2,name:'五分钟攻防',rules:custom},
  {version:1,name:'初稿',rules:DEFAULT_RULES}
]};

function editor(works=[]) {
  const frames = [], requests = [];
  const a = {
    root:{addEventListener(){},querySelector(){return null;}},
    lobby:{players:[]},
    el(){return {};},
    paint(){frames.push(s.sheet());},
    setPage(p){this.page=p; if(p==='workshop')this.paint();},
    send(op,data){requests.push([op,data]);return true;},
    toast(){},
  };
  const s = new Workshop(a);
  const last = ()=>requests.at(-1)[1];
  const reply = (payload={}, req=last())=>s.receive({what:'workshop',requestId:req.requestId,action:req.action,
    remaining:9,enabled:true,...payload});
  const input = (key,value)=>s.input({dataset:{ws:key},value,setAttribute(){}});
  s.open();
  assert.equal(last().action,'list');
  reply({works});
  return {s,a,requests,last,reply,input,click:k=>s.click('ws/'+k)};
}

test('sample preview is read-only until applied, later edits use the applied basis and undo',()=>{
  const {s,click,input,last,reply} = editor();
  click('sample');
  click('generate');
  assert.match(last().text,/箭塔伤害翻倍/);
  assert.deepEqual(last().rules,DEFAULT_RULES);
  reply({patch});
  assert.match(s.sheet().body,/应用 4 项/);
  for(const text of ['01:00','02:00','03:00','04:30','05:00','15:00'])assert.ok(s.sheet().body.includes(text));
  assert.deepEqual(s.rules,DEFAULT_RULES);
  click('apply');
  assert.deepEqual(s.rules,custom);
  input('text','把箭塔伤害改成 12，其他不动');
  click('generate');
  assert.deepEqual(last().rules,custom);
  reply({patch:{towerDamage:12}});
  assert.match(s.sheet().body,/应用 1 项/);
  click('apply');
  assert.equal(s.rules.towerDamage,12);
  click('undo');
  assert.deepEqual(s.rules,custom);
  click('try');
  assert.deepEqual(last().rules,custom);
  assert.equal(last().practice,'solo');
  s.open();
  reply({works:[],enabled:false});
  assert.deepEqual(s.rules,custom);
  assert.match(s.sheet().body,/AI 暂不可用/);
});

test('partial and invalid model suggestions, input preservation, interrupted requests and late replies',()=>{
  const {s,click,input,last,reply,requests} = editor();
  const cached = s.sheet();
  input('text','<img onerror=alert()>'.repeat(20));
  assert.equal(s.sheet(),cached,'periodic lobby refresh keeps the live input');
  click('generate');
  assert.equal(requests.length,1);
  assert.doesNotMatch(s.sheet().body,/<img onerror/);
  input('text','5 分钟消床，伤害 99，再加落雷');
  click('generate');
  reply({patch:{bedMinute:5},issues:['伤害超出范围','不支持落雷','<script>']});
  assert.match(s.sheet().body,/不支持落雷/);
  assert.doesNotMatch(s.sheet().body,/<script>/);
  click('reject');
  click('generate');
  const old = last();
  click('manual');
  click('more/digMs');
  click('back');
  reply({patch},old);
  assert.equal(s.rules.digMs,3000);
  assert.equal(s.suggestion,null);
  click('generate');
  reply({patch:{bedMinute:1}});
  assert.equal(s.suggestion,null);
  assert.match(s.sheet().body,/无效/);
  click('generate');
  reply({error:'生成超时'});
  assert.equal(s.rules.digMs,3000);
  assert.match(s.sheet().body,/生成超时/);
  s.clear();
  reply({patch});
  assert.equal(s.suggestion,null);
  assert.equal(s.text,'');
});

test('six controls, boundary and reset confirmation, unsaved leave protection',()=>{
  const {s,click,a} = editor();
  click('manual');
  assert.equal((s.sheet().body.match(/ws\/more\//g)||[]).length,6);
  for(let i=0;i<8;i++)click('less/bedMinute');
  assert.equal(s.rules.bedMinute,5);
  click('reset');
  assert.equal(s.rules.bedMinute,5);
  click('confirm');
  assert.deepEqual(s.rules,DEFAULT_RULES);
  click('undo');
  click('back');
  click('back');
  assert.equal(a.page,'workshop');
  assert.match(s.sheet().body,/放弃未保存/);
  click('confirm');
  assert.equal(a.page,'lobby');
});

test('private version editing, conflict, restore-by-snapshot, validation and delete confirmation',()=>{
  const {s,click,last,reply,input,requests} = editor([saved]);
  click('library');
  click('rename/0');
  input('name','测'.repeat(17));
  click('submit');
  assert.equal(requests.length,1);
  input('name','改名后');
  click('submit');
  assert.equal(last().version,2);
  assert.equal(last().id,'mine');
  reply({error:'版本冲突'});
  assert.match(s.sheet().body,/另存新作品/);
  assert.equal(s.name,'改名后');
  click('copy');
  input('name','  副本  ');
  click('submit');
  assert.equal(last().version,0);
  assert.equal(last().name,'副本');
  assert.equal(last().id,undefined);
  const copy = {...saved,id:'copy',name:'副本'};
  reply({works:[saved,copy],savedId:'copy'});
  click('history/0');
  click('restore/1');
  click('confirm');
  assert.equal(last().name,'初稿');
  assert.equal(last().version,2);
  assert.deepEqual(last().rules,DEFAULT_RULES);
  reply({works:[saved],savedId:'mine'});
  click('delete/0');
  assert.equal(last().action,'save');
  click('confirm');
  assert.equal(last().action,'delete');
  assert.equal(last().version,2);
  reply({works:[]});
  assert.equal(s.works.length,0);
});

test('author invites one or three compatible players by id and version only, with escaped summary',()=>{
  const {s,click,a,last,requests} = editor([saved]);
  click('library');
  click('pick/0');
  assert.match(s.sheet().body,/暂无空闲好友/);
  a.lobby.players = ['A','B','C','D'].map(id=>({id,name:id+'<svg>',workshop:id!=='D'}));
  assert.doesNotMatch(s.sheet().body,/<svg>|D&amp;|D&lt;/);
  click('friend/A');
  click('send');
  assert.deepEqual(last().others,['A']);
  click('size/2');
  ['A','B','C'].forEach(id=>click('friend/'+id));
  click('send');
  assert.equal(last().size,2);
  assert.equal(last().version,2);
  assert.equal(last().rules,undefined);
  a.lobby.players.shift();
  click('send');
  assert.equal(requests.length,3);
  const summary = workshopSummary({...saved,name:'<img>',author:'<script>'});
  assert.match(summary,/不计榜/);
  assert.doesNotMatch(summary,/<img>|<script>/);
  assert.match(summary,/01:00 \/ 02:00 \/ 03:00/);
});
