import test from 'node:test';
import assert from 'node:assert/strict';
import {returnSpot} from '../scripts/arcade/returnSpot.js';
const at={x:8,y:10.25,z:4};
const land=read=>returnSpot(at,1.75,read,48);
test('A safe arcade return preserves the precise position',()=>{
  assert.equal(land((x,y)=>y<=8?1:0),at);
});
test('A new wall or a missing floor sends the player to a nearby supported spot',()=>{
  for(const h of [0,14]){
    const p=land((x,y,z)=>y<=(x===8&&z===4?h:8)?1:0);
    assert.ok(Math.max(Math.abs(p.x-8),Math.abs(p.z-4))===1);
    assert.equal(p.y,10.27);
  }
});
test('Return to spawn when the area is no longer habitable',()=>{
  const p=land((x,y,z)=>x===32&&z===32&&y===18?1:0);
  assert.deepEqual(p,{x:32,y:20.27,z:32});
});
