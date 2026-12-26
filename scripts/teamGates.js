export function duelGate(site,west,inside=false) {
  return {x:site.x+(west?(inside?2:-1):(inside?31:34)),y:site.y+2.25,z:site.z+12};
}

export function nearGate(site,p) {
  if (!site || !p) return -1;
  return [true,false].findIndex(west=>{
    const gate=duelGate(site,west);
    return Math.hypot(p.x-gate.x,p.y-gate.y,p.z-gate.z)<=4;
  });
}
