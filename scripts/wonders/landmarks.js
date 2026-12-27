// Coordinates in this file are local to a 32 x 32 chunk. Reserve at least
// three clear blocks over stairs, and keep all builds below the cloud layer.
export const stairs = [
  [0,2],[1,2],[2,2],[2,1],[2,0],[2,-1],[2,-2],[1,-2],
  [0,-2],[-1,-2],[-2,-2],[-2,-1],[-2,0],[-2,1],[-2,2],[-1,2]
];

export function landmarks({h,id,set,each,roll,site,style,floor,water,original}) {
  if(h<=water || h>16) return;
  const sand=id(16,h,16)===8;
  const flatten=(x,z,y,block)=>{
    const top=floor(x,z);
    for(let j=top+1;j<y;j++) set(x,j,z,2);
    set(x,y,z,block);
    for(let j=y+1;j<=top;j++) set(x,j,z,0);
  };
  if (sand && style<.63) {
    each(7,(x,z,i,j,d)=>{
      if(d>6.5) return;
      const pond=i*i+j*j*1.45<19;
      flatten(x,z,h-(pond?1:0),pond?8:d<5.2?1:8);
    });
    for(const [x,z] of [[12,13],[21,15],[14,21]]) {
      for(let n=1;n<=5;n++) set(x,h+n,z,11);
      for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) for(let n=0;n<=3;n++)
        set(x+dx*n,h+6-(n===3?1:0),z+dz*n,12);
      set(x,h+7,z,12);
    }
    site('oasis',16,h-1,16);
  } else if (sand && style<.94 && h>=water+4) {
    const pose=Math.floor(roll(91)*3);
    each(8,(x,z,i,j)=>{
      if(Math.abs(j)>4 || Math.abs(i)>7) return;
      flatten(x,z,h,8);
      if(!j) set(x,h+1,z,49);
      if(original && i%2===0 && i<=4 && i>=-4) {
        const arch=[0,1,1,2,3,3,2];
        for (const s of [-1,1]) for (let y=0;y<arch.length;y++)
          set(x,h+y,z+s*arch[y],49);
      }
    });
    // Build each rib only once, after grading the sand. Some ribs are
    // shattered or leaning, with their missing tips reclining on the dune.
    if(!original) for(let i=-4;i<=4;i+=2) for(const s of [-1,1]) {
      const broken=(i+4+pose+(s>0?1:0))%3===0;
      const arch=pose===1?[0,1,2,3,3,3,2]:[0,1,1,2,3,3,2];
      const count=broken?3:7;
      for(let y=0;y<count;y++) {
        const tilt=pose===2 && y>4 ? -1 : 0;
        set(16+i+tilt,h+y,16+s*arch[y],49);
      }
      if(broken) for(let k=2;k<=4;k++) set(16+i,h+(k===4?0:1),16+s*k,49);
    }
    for(const s of [-1,1]){
      for(let j=0;j<=2;j++) for(let y=2;y<=4;y++)
        if(y!==3||j!==2) set(22,h+y,16+s*j,49);
      set(23,h+2,16+s,49);
      set(23,h+1,16+s,49);
    }
    set(17,h-3,17,47);
    site('fossil',17,h-3,17,{pose:original?0:pose});
  } else if (style<.45 && h<=14) {
    // Hollow trunk. The door faces south. Steps wrap around a living core.
    each(7,(x,z,i,j,d)=>{
      if(d<4.7) {
        flatten(x,z,h,6);
        const ring=Math.max(Math.abs(i),Math.abs(j))===3;
        for(let n=1;n<=14;n++){
          if(ring && !(j===3&&Math.abs(i)<=1&&n<=3)) {
            const slit=i===0&&n%4===0;
            set(x,h+n,z,slit?46:6);
          } else if(!i && !j) set(x,h+n,z,11);
        }
      }
      if(d<7 && d>3.8 && i*j===0 && j<=0) set(x,h+1,z,6);
      if (d<7 && d>3.7) for(let n=11;n<=14;n++)
        if(d+Math.abs(n-12)*.9<=7) set(x,h+n,z,12);
      if(d<5.6) set(x,h+15,z,12);
    });
    stairs.forEach(([i,j],n)=>set(16+i,h+Math.ceil(n*.68),16+j,6));
    for(const [i,j] of [[-1,1],[-1,0],[0,1],[1,1]]) set(16+i,h+11,16+j,6);
    site('elder',15,h+11,17);
  } else if (style<.60) {
    for(const [x,z,size] of [[16,16,10],[8,11,7],[23,22,8],[10,23,6]]) {
      const ground=floor(x,z);
      if(ground<water || ground+size+2>=30 || (x!==16 && ![1,10,14].includes(id(x,ground,z)))) continue;
      for(let n=1;n<size;n++) set(x,ground+n,z,48);
      const r=size===10?4:3;
      for(let i=-r;i<=r;i++) for(let j=-r;j<=r;j++){
        const d=Math.hypot(i,j);
        if(d>r+.1) continue;
        const y=ground+size-(d>r-1?1:0);
        set(x+i,y,z,(Math.abs(i*3+j*7)%11===2)?48:50);
        if(d<=r-1) set(x+i,y-1,z,50);
      }
      if(size===10) {
        for(let n=1;n<=10;n++) set(x,ground+n,z+1,15);
        site('cap',16,h+10,16);
      }
    }
  } else if (style<.705) {
    const shape=original?1:Math.floor(roll(92)*3);
    each(original?6:8,(x,z,i,j,d)=>{
      if(shape===0) d=Math.hypot(i*1.23,j*1.13);
      if(shape===2) d=Math.min(Math.hypot((i+1)*.85,j*.94),Math.hypot(i-4,j-2)+2);
      if(d>5.5+Math.sin(j)*.6) return;
      for(let y=18;y<25;y++) set(x,y,z,0);
      for(let n=0;n<=Math.floor((6-d)*[.68,.88,1.04][shape]);n++)
        set(x,25-n,z,n===0?1:n===1?2:3);
      for(let y=26;y<=31;y++) set(x,y,z,0);
    });
    for(let y=26;y<29;y++)set(14,y,14,6);
    for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)set(14+i,29,14+j,44);
    set(14,28,15,45);
    site('isle',16,25,16,{shape});
  }
}
