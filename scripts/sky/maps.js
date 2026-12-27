// All positions are integer block centres. Maps are shared only as immutable
// geometry. Placed blocks, mine queues, selection and seed belong to each game.
function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const part of Object.values(value)) freeze(part);
    Object.freeze(value);
  }
  return value;
}

function base(side) {
  const x = 26 * side;
  return {
    x, z: 0,
    spawns: [-1, 1].map(z => ({ x: x + side * 3, y: .5, z })),
    beds: [0, 1].map(z => ({ x: x - side * 3, y: 1, z })),
    shop: { x, y: .5, z: -4 },
    chest: { x: x + side, y: .5, z: -4 },
    edge: x - side * 6,
  };
}

const bases = { red: base(-1), blue: base(1) };
const mines = [
  ...Object.entries(bases).flatMap(([team, { x }]) =>
    ['iron', 'gold'].map((kind, i) => ({
      id: team + '-' + kind, team, kind, x: x + Math.sign(x) * (2 * i - 1), y: .5, z: 4,
    }))),
  { id: 'north', team: null, kind: 'diamond', x: 0, y: .5, z: -18 },
  { id: 'south', team: null, kind: 'diamond', x: 0, y: .5, z: 18 },
  { id: 'center', team: null, kind: 'emerald', x: 0, y: .5, z: 0 },
];

const bounds = { x:34, z:24, height:8 };
const storm = { x:0, z:0, final:6.5 };
const sides = [-1,1];
const pads = [
  { id:'red', x:bases.red.x, z:0, r:6 },
  { id:'blue', x:bases.blue.x, z:0, r:6 },
  { id:'center', x:0, z:0, r:6 },
  { id:'north', x:0, z:-18, r:4 },
  { id:'south', x:0, z:18, r:4 },
];

// Every pad is a non-overlapping rectangle. Squares have a single radius.
// The colour key of the two relays also tells opponents which lane they're on.
const relays = sides.flatMap(s => sides.map(t => ({
  id:s<0?'dawn':'dusk', x:t*13, z:s*4, r:2, flat:true,
})));
const ring = sides.flatMap(s => [
  { id:'ring', x:s*9, z:0, rx:1, rz:10, flat:true },
  { id:'ring', x:0, z:s*9, rx:7, rz:1, flat:true },
  { id:'spoke', x:s*5, z:0, rx:2, rz:1, flat:true },
  { id:'spoke', x:0, z:s*5, rx:1, rz:2, flat:true },
  { id:'spur', x:0, z:s*12, rx:1, rz:1, flat:true },
]);

function layout(id,name,tip,islands,lanes,midEdge) {
  return { id, name, tip, version:1, islands, bases, mines, bounds, storm, lanes, midEdge };
}
export const MAPS = freeze({
  palace:layout('palace','云海天宫','直桥五岛，先占中岛再向两翼抢钻。',pads,[-2,3],6),
  rainbow:layout('rainbow','双虹渡','南北分线，借接力小岛铺桥或绕后。',[...pads,...relays],[-4,4],6),
  ring:layout('ring','星环谷','沿外环截击，经四座短桥进入中心矿台。',[
    ...pads.map(i=>i.id==='center'?{...i,r:2}:i),...ring,
  ],[-1,1],10),
});
export const MAP_IDS = Object.freeze(Object.keys(MAPS));

// Roll once when a new random table is formed, never in a renderer or on load.
export function pickMap(choice,roll) {
  if (choice!=='random') return MAP_IDS.includes(choice)?choice:'palace';
  const f=roll??Math.random();
  if (!Number.isFinite(f)||f<0||f>=1) throw new RangeError('地图抽签超出范围');
  return MAP_IDS[Math.floor(f*MAP_IDS.length)];
}

export function mapFor(m) {
  return MAP_IDS.includes(m?.mapId)?MAPS[m.mapId]:MAPS.palace;
}

// Translate a serializable id + seed into a frozen per-match descriptor.
// Retained saves from before the first map version use the classic board.
export function matchMap(m) {
  return Object.freeze({...mapFor(m),seed:m.seed??0});
}
