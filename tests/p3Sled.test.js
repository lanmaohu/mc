import assert from 'node:assert/strict';
import test from 'node:test';
import { resetTeam, pressBand, crossBand, teamwork } from '../scripts/server/sledCoop.js';
import { BOOSTS } from '../scripts/snow/layout.js';
import { startRide, advanceRide } from '../scripts/snow/rides.js';

function crew() {
  const s = {front:{sledTeam:true},rear:{sledTeam:true},run:startRide('sled'),ready:0};
  resetTeam(s);
  return s;
}
const press = (s,pad,time,seq=1,player=s.rear)=>pressBand(s,player,{seq,round:1,pad},time);
function hit(s,i,t) {
  const {x,z} = BOOSTS[i];
  Object.assign(s.run,{x,z:z-.02,speed:10,lateral:0});
  advanceRide(s.run,{},.002,(index,contact)=>{
    assert.equal(index,i);
    assert.ok(contact);
    crossBand(s,i,contact,t);
  });
}
test('ordinary physics first; only a matched rear press at -800..250 ms changes speed once',()=>{
  const plain = crew();
  hit(plain,0,1000);
  assert.ok(plain.run.speed>14.9);
  for(const delta of [-801,-800,-799,0,249,250,251]) {
    const s = crew();
    if (delta<=0) press(s,0,1000+delta);
    hit(s,0,1000);
    if (delta>0) press(s,0,1000+delta);
    const valid = delta>=-800 && delta<=250;
    assert.equal(s.boosts,Number(valid));
    assert.equal(s.run.count,1);
    assert.ok(Math.abs(s.run.speed-plain.run.speed*(valid?1.12:1))<1e-8);
    if (valid) {
      press(s,0,1250,4);
      assert.equal(s.boosts,1);
    }
  }
});
test('three different bands at most, no accidental repeat on a later round and explicit speed cap',()=>{
  const s = crew();
  for (let i=0;i<3;i++) {
    press(s,i,1000+i*2000,i+1);
    hit(s,i,1100+i*2000);
    assert.equal(s.boosts,i+1);
  }
  assert.equal(s.run.count,3);
  resetTeam(s);
  press(s,0,800,5);
  hit(s,0,1000);
  assert.equal(s.boosts,0);
  s.run.speed = 22;
  pressBand(s,s.rear,{pad:0,seq:1,round:2},1111);
  assert.equal(s.run.speed,23);
  assert.match(s.run.event,/已达极速/);
});
test('wrong band, missed band, lost packets, front seat and no input preserve normal physics',()=>{
  const s = crew();
  press(s,0,250,1,s.front);
  press(s,1,400,2);
  press(s,0,500,2);
  hit(s,0,1000);
  assert.equal(s.boosts,0);
  press(s,1,2100,5);
  crossBand(s,1,false,2200);
  assert.match(s.run.event,/错过/);
  hit(s,2,4000);
  assert.equal(s.boosts,0);
  assert.equal(teamwork(s,4250).prompt,2);
  assert.equal(teamwork(s,4251).prompt,null);
  const a = startRide('sled'), b = startRide('sled');
  for (let i=0;i<330;i++) {
    advanceRide(a,{},.05);
    advanceRide(b,{},.05,()=>{});
  }
  assert.deepEqual(a,b);
  assert.ok(a.finished);
});
