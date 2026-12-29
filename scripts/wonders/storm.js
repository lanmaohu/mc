import { THUNDERWOOD_ID } from '../inventoryModel.js';

// A strike has to hit an untouched, exposed tree column. Avoid player builds,
// protected structures and underground timber. The resulting wood is an edit.
export function struckWood(impact,read,editable,random=Math.random) {
  if (!impact || random()>=.65) return null;
  const {x,z}=impact;
  let y=30;
  const leaves=[7,12,44,45];
  while(y>1 && [0,9,...leaves].includes(read(x,y,z))) y--;
  if(![6,11].includes(read(x,y,z))) return null;
  while(y>1 && [6,11].includes(read(x,y-1,z))) y--;
  if(![1,10,14].includes(read(x,y-1,z)) || !editable(x,y,z)) return null;
  return {x,y,z,blockId:THUNDERWOOD_ID};
}
