// src/raceview/trackPainter.js
// Canvas painter for the race-view world built by trackWorld.js.
// Top-down, softly painted look: mottled grass, gravel traps, dark asphalt with
// white edge lines and rubbered line, red/white kerbs, tyre barriers, pit
// complex, grandstands and tree clumps. Everything is procedural.

import {seededRandom} from "./trackWorld.js";

const PALETTE={
  grassA:"#6f9a3c",
  grassB:"#7fa846",
  grassC:"#5f8a33",
  grassDark:"#4f7a2b",
  dirt:"#b9a26c",
  gravel:"#d8c391",
  gravelDark:"#c4ac76",
  asphalt:"#45474c",
  asphaltDark:"#393b40",
  rubber:"rgba(22,22,26,.28)",
  edgeLine:"#eceae2",
  kerbRed:"#c8231b",
  kerbWhite:"#f2f0ea",
  tyre:"#2b2420",
  tyreBand:"#7a5a3a",
  concrete:"#c9c6bd",
  concreteDark:"#a9a59b",
  roof:"#d8d5cc",
  treeDark:"#2f5a24",
  treeMid:"#3f7230",
  treeLight:"#5a8d3d",
  shadow:"rgba(10,20,5,.28)",
  pitLine:"#f4f1e8",
  boxYellow:"#e0b21f",
};

function makeCanvas(width,height){
  if(typeof OffscreenCanvas!=="undefined")return new OffscreenCanvas(width,height);
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  return canvas;
}

function hexToRgb(hex){
  const value=parseInt(hex.slice(1),16);
  return [(value>>16)&255,(value>>8)&255,value&255];
}

// Tileable value noise texture, `octaves` summed, mapped between two colours.
function noiseTexture(size,{seed=1,colors=["#000","#fff"],octaves=[[8,.6],[32,.3],[size/2,.1]],contrast=1}={}){
  const canvas=makeCanvas(size,size);
  const ctx=canvas.getContext("2d");
  const image=ctx.createImageData(size,size);
  const rnd=seededRandom(seed);
  const layers=octaves.map(([cells,weight])=>{
    const c=Math.max(1,Math.round(cells));
    const grid=Array.from({length:c*c},()=>rnd());
    return {c,weight,grid};
  });
  const smooth=(t)=>t*t*(3-2*t);
  const stops=colors.map(hexToRgb);
  for(let y=0;y<size;y+=1){
    for(let x=0;x<size;x+=1){
      let value=0;
      for(const {c,weight,grid} of layers){
        const fx=x/size*c,fy=y/size*c;
        const x0=Math.floor(fx),y0=Math.floor(fy);
        const tx=smooth(fx-x0),ty=smooth(fy-y0);
        const g=(gx,gy)=>grid[((gy%c+c)%c)*c+((gx%c+c)%c)];
        const top=g(x0,y0)+(g(x0+1,y0)-g(x0,y0))*tx;
        const bottom=g(x0,y0+1)+(g(x0+1,y0+1)-g(x0,y0+1))*tx;
        value+=(top+(bottom-top)*ty)*weight;
      }
      value=Math.max(0,Math.min(1,.5+(value-.5)*contrast));
      const scaled=value*(stops.length-1);
      const i=Math.min(stops.length-2,Math.floor(scaled));
      const t=scaled-i;
      const a=stops[i],b=stops[i+1];
      const offset=(y*size+x)*4;
      image.data[offset]=a[0]+(b[0]-a[0])*t;
      image.data[offset+1]=a[1]+(b[1]-a[1])*t;
      image.data[offset+2]=a[2]+(b[2]-a[2])*t;
      image.data[offset+3]=255;
    }
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

const textureCache=new Map();
function textures(palette=null){
  const key=JSON.stringify(palette||{});
  if(textureCache.has(key))return textureCache.get(key);
  const grass=Array.isArray(palette?.grass)&&palette.grass.length===3?palette.grass:[PALETTE.grassC,PALETTE.grassA,PALETTE.grassB];
  const dirtBase=palette?.dirt||PALETTE.dirt;
  const set={
    grass:noiseTexture(256,{seed:11,colors:grass,octaves:[[4,.55],[16,.3],[64,.15]],contrast:1.4}),
    canal:noiseTexture(128,{seed:71,colors:["#3c4a3c","#475646","#55634f"],octaves:[[3,.6],[24,.4]],contrast:1.1}),
    roof:noiseTexture(64,{seed:83,colors:["#9a4b34","#b55d3f","#c97a57"],octaves:[[8,1]],contrast:1}),
    gravel:noiseTexture(128,{seed:23,colors:[PALETTE.gravelDark,PALETTE.gravel,"#e6d4a8"],octaves:[[8,.3],[64,.7]],contrast:1.6}),
    asphalt:noiseTexture(128,{seed:37,colors:[PALETTE.asphaltDark,PALETTE.asphalt,"#505257"],octaves:[[6,.35],[64,.65]],contrast:1.3}),
    concrete:noiseTexture(128,{seed:41,colors:[PALETTE.concreteDark,PALETTE.concrete,"#d6d3ca"],octaves:[[6,.5],[48,.5]],contrast:1.1}),
    dirt:noiseTexture(128,{seed:53,colors:["#a48f5c",dirtBase,"#c9b37f"],octaves:[[6,.5],[48,.5]],contrast:1.3}),
    water:noiseTexture(256,{seed:67,colors:["#355e5f","#3f6c6b","#4b7a74"],octaves:[[3,.5],[12,.3],[48,.2]],contrast:1.2}),
  };
  textureCache.set(key,set);
  return set;
}

// Patterns are anchored in world space and sized in metres so they stay put
// while the camera pans and scale naturally with zoom.
function worldPattern(ctx,texture,metresPerTile,rotateDeg=0){
  const pattern=ctx.createPattern(texture,"repeat");
  const s=metresPerTile/texture.width;
  if(pattern&&typeof DOMMatrix!=="undefined")pattern.setTransform(new DOMMatrix().rotate(rotateDeg).scale(s,s));
  return pattern;
}

function tracePath(ctx,points,closed=false){
  ctx.beginPath();
  points.forEach(([x,y],index)=>index?ctx.lineTo(x,y):ctx.moveTo(x,y));
  if(closed)ctx.closePath();
}

function strokePath(ctx,points,{width,color,closed=false,dash=null,cap="round",alpha=1}){
  ctx.save();
  ctx.globalAlpha=alpha;
  tracePath(ctx,points,closed);
  ctx.lineWidth=width;
  ctx.strokeStyle=color;
  ctx.lineJoin="round";
  ctx.lineCap=cap;
  if(dash)ctx.setLineDash(dash);
  ctx.stroke();
  ctx.restore();
}

function fillBand(ctx,inner,outer,fill){
  ctx.beginPath();
  inner.forEach(([x,y],index)=>index?ctx.lineTo(x,y):ctx.moveTo(x,y));
  for(let index=outer.length-1;index>=0;index-=1)ctx.lineTo(outer[index][0],outer[index][1]);
  ctx.closePath();
  ctx.fillStyle=fill;
  ctx.fill();
}

function rotatedRect(ctx,x,y,heading,length,depth,fill,stroke=null,lineWidth=.4){
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(heading);
  ctx.fillStyle=fill;
  ctx.fillRect(-length/2,-depth/2,length,depth);
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lineWidth;ctx.strokeRect(-length/2,-depth/2,length,depth);}
  ctx.restore();
}

function inView(view,x,y,pad){
  return x>view.x-pad&&x<view.x+view.w+pad&&y>view.y-pad&&y<view.y+view.h+pad;
}

function drawGround(ctx,world,view,tex){
  ctx.fillStyle=worldPattern(ctx,tex.grass,173,0);
  ctx.fillRect(view.x,view.y,view.w,view.h);
  // Two more grass layers at unrelated scales and angles hide the repeat.
  ctx.save();
  ctx.globalAlpha=.45;
  ctx.fillStyle=worldPattern(ctx,tex.grass,461,37);
  ctx.fillRect(view.x,view.y,view.w,view.h);
  ctx.globalAlpha=.25;
  ctx.fillStyle=worldPattern(ctx,tex.grass,61,71);
  ctx.fillRect(view.x,view.y,view.w,view.h);
  ctx.restore();
  // Worn dirt patches.
  const dirt=worldPattern(ctx,tex.dirt,40);
  for(const patch of world.patches){
    if(!inView(view,patch.x,patch.y,80))continue;
    ctx.save();
    ctx.translate(patch.x,patch.y);
    ctx.rotate(patch.rot);
    ctx.globalAlpha=.55;
    ctx.beginPath();
    ctx.ellipse(0,0,patch.rx,patch.ry,0,0,Math.PI*2);
    ctx.fillStyle=dirt;
    ctx.filter="blur(2px)";
    ctx.fill();
    ctx.restore();
  }
}

function drawWater(ctx,world,tex){
  for(const body of world.water||[]){
    const pts=body.points;
    // Muddy bank, then reeds, then the water itself with a darker deep zone.
    ctx.save();
    tracePath(ctx,pts,true);
    ctx.lineJoin="round";
    ctx.strokeStyle="rgba(120,110,70,.55)";ctx.lineWidth=9;ctx.stroke();
    ctx.strokeStyle="#4d6b2c";ctx.lineWidth=4.5;ctx.stroke();
    ctx.fillStyle=tex.water?worldPattern(ctx,tex.water,90,12):"#3e6a6a";
    ctx.fill();
    ctx.clip();
    // Inner shading: a thick dark stroke clipped to the inside reads as depth.
    tracePath(ctx,pts,true);
    ctx.strokeStyle="rgba(20,40,40,.28)";ctx.lineWidth=60;ctx.filter="blur(6px)";ctx.stroke();
    ctx.filter="none";
    tracePath(ctx,pts,true);
    ctx.strokeStyle="rgba(150,180,160,.35)";ctx.lineWidth=2.2;ctx.stroke();
    ctx.restore();
  }
}

function drawGravel(ctx,world,tex){
  const fill=worldPattern(ctx,tex.gravel,18);
  for(const zone of world.gravel){
    // Soft halo so the trap blends into the grass.
    ctx.save();
    ctx.globalAlpha=.35;
    fillBand(ctx,zone.inner,zone.outer,PALETTE.dirt);
    tracePath(ctx,[...zone.inner,...zone.outer.slice().reverse()],true);
    ctx.lineWidth=3;ctx.strokeStyle=PALETTE.dirt;ctx.lineJoin="round";ctx.stroke();
    ctx.restore();
    fillBand(ctx,zone.inner,zone.outer,fill);
  }
}

function drawBarriers(ctx,world){
  for(const barrier of world.barriers){
    if(barrier.kind==="armco"){
      strokePath(ctx,barrier.path,{width:1.1,color:"rgba(0,0,0,.25)"});
      strokePath(ctx,barrier.path,{width:.55,color:"#d6d8da"});
      strokePath(ctx,barrier.path,{width:.55,color:"#7c8085",dash:[.25,3.75],cap:"butt"});
      continue;
    }
    strokePath(ctx,barrier.path,{width:barrier.widthM+.6,color:"rgba(0,0,0,.35)"});
    strokePath(ctx,barrier.path,{width:barrier.widthM,color:PALETTE.tyre});
    strokePath(ctx,barrier.path,{width:barrier.widthM*.55,color:PALETTE.tyreBand,dash:[.9,.9],cap:"butt"});
  }
}

function drawTrack(ctx,world,tex){
  const loop=world.centre;
  const w=world.trackWidthM;
  // Grass verge shadow + edge.
  strokePath(ctx,loop,{width:w+5,color:"rgba(40,60,20,.35)",closed:true});
  strokePath(ctx,loop,{width:w+.4,color:PALETTE.asphaltDark,closed:true});
  strokePath(ctx,loop,{width:w-.35,color:worldPattern(ctx,tex.asphalt,14),closed:true});
  // White edge lines sit just inside the asphalt edge.
  const n=world.samples.length;
  const left=[],right=[],rubber=[];
  for(let index=0;index<n;index+=1){
    const s=world.samples[index];
    const inset=w/2-.55;
    left.push([s.x+s.nx*inset,s.y+s.ny*inset]);
    right.push([s.x-s.nx*inset,s.y-s.ny*inset]);
    // Rubbered line drifts toward the inside of corners.
    const bias=(s.lineBias||0)*w*.28;
    rubber.push([s.x+s.nx*bias,s.y+s.ny*bias]);
  }
  strokePath(ctx,rubber,{width:w*.42,color:"rgba(20,20,24,.16)",closed:true});
  strokePath(ctx,rubber,{width:w*.2,color:"rgba(16,16,20,.18)",closed:true});
  strokePath(ctx,left,{width:.42,color:PALETTE.edgeLine,closed:true,alpha:.92});
  strokePath(ctx,right,{width:.42,color:PALETTE.edgeLine,closed:true,alpha:.92});
}

function drawKerbs(ctx,world){
  for(const kerb of world.kerbs){
    strokePath(ctx,kerb.path,{width:kerb.widthM+.3,color:"rgba(0,0,0,.25)",cap:"butt"});
    strokePath(ctx,kerb.path,{width:kerb.widthM,color:PALETTE.kerbWhite,cap:"butt"});
    strokePath(ctx,kerb.path,{width:kerb.widthM,color:PALETTE.kerbRed,dash:[1.6,1.6],cap:"butt"});
  }
}

function drawPitLane(ctx,world,tex){
  const pit=world.pit;
  if(!pit.lane.length)return;
  strokePath(ctx,pit.lane,{width:pit.widthM+1.2,color:PALETTE.edgeLine});
  strokePath(ctx,pit.lane,{width:pit.widthM,color:worldPattern(ctx,tex.asphalt,14)});
  // Dashed separation line on the track side of the pit lane.
  const toTrack=-(pit.awaySign||1);
  const sep=pit.samples.map((s)=>[s.x+s.nx*toTrack*(pit.widthM/2-.4),s.y+s.ny*toTrack*(pit.widthM/2-.4)]);
  strokePath(ctx,sep,{width:.3,color:PALETTE.pitLine,dash:[3,3],cap:"butt"});
  // Yellow pit-box frames.
  for(const garage of pit.garages){
    ctx.save();
    ctx.translate(garage.boxX,garage.boxY);
    ctx.rotate(garage.boxHeading??garage.heading);
    ctx.strokeStyle=PALETTE.boxYellow;
    ctx.lineWidth=.35;
    ctx.strokeRect(-3,-1.6,6,3.2);
    ctx.restore();
  }
}

function drawPitBuildings(ctx,world,tex){
  const pit=world.pit;
  if(!pit.building)return;
  const b=pit.building;
  // Local frame: u along the pit straight, v away from the pit lane.
  const vSign=Math.sign((-Math.sin(b.heading))*b.awayX+Math.cos(b.heading)*b.awayY)||1;
  const local=(x,y,fn)=>{ctx.save();ctx.translate(x,y);ctx.rotate(b.heading);ctx.scale(1,vSign);fn();ctx.restore();};

  // Paddock: plain concrete with painted bays, trucks and motorhomes.
  if(pit.paddock){
    const p=pit.paddock;
    local(p.x,p.y,()=>{
      ctx.fillStyle=worldPattern(ctx,tex.concrete,20);
      ctx.fillRect(-p.lengthM/2,-p.depthM/2,p.lengthM,p.depthM);
      ctx.strokeStyle="rgba(90,88,80,.35)";ctx.lineWidth=.35;
      ctx.strokeRect(-p.lengthM/2,-p.depthM/2,p.lengthM,p.depthM);
    });
  }
  for(const truck of pit.trucks||[]){
    ctx.save();ctx.translate(truck.x,truck.y);ctx.rotate(truck.heading);
    ctx.fillStyle="rgba(0,0,0,.28)";ctx.fillRect(-7.4,-1.0,16,2.9);
    ctx.fillStyle="#eceae4";ctx.fillRect(-8,-1.3,13,2.6);       // trailer
    ctx.fillStyle=truck.color;ctx.fillRect(5.3,-1.25,2.7,2.5);   // cab
    ctx.fillRect(-8,-.35,13,.7);                                  // livery stripe
    ctx.strokeStyle="rgba(40,40,40,.5)";ctx.lineWidth=.15;ctx.strokeRect(-8,-1.3,13,2.6);
    ctx.restore();
  }
  for(const home of pit.motorhomes||[]){
    ctx.save();ctx.translate(home.x,home.y);ctx.rotate(home.heading);
    ctx.fillStyle="rgba(0,0,0,.25)";ctx.fillRect(-4.6,-1.1,10,2.9);
    ctx.fillStyle="#f6f5f0";ctx.fillRect(-5,-1.4,10,2.8);
    ctx.fillStyle=home.color;ctx.fillRect(-5,1.0,10,.4);
    // Awning
    ctx.fillStyle="rgba(255,255,255,.75)";ctx.fillRect(-4,-3.6,8,2.1);
    ctx.fillStyle=home.color;ctx.globalAlpha=.6;ctx.fillRect(-4,-3.6,8,.5);
    ctx.restore();
  }

  // Pit building: one long block, garages open onto the pit lane.
  local(b.x,b.y,()=>{
    const L=b.lengthM,D=b.depthM;
    ctx.fillStyle="rgba(0,0,0,.32)";ctx.fillRect(-L/2+1.2,-D/2+1.2,L,D);
    ctx.fillStyle=PALETTE.roof;ctx.fillRect(-L/2,-D/2,L,D);
    ctx.fillStyle="#c4c0b6";ctx.fillRect(-L/2,D/2-6,L,6);            // rear offices
    ctx.strokeStyle="#77746b";ctx.lineWidth=.3;ctx.strokeRect(-L/2,-D/2,L,D);
  });
  for(const garage of pit.garages){
    ctx.save();ctx.translate(garage.x,garage.y);ctx.rotate(garage.heading);ctx.scale(1,vSign);
    const len=garage.lengthM,dep=garage.depthM;
    // Open door (dark interior) on the lane side, team-coloured frame.
    ctx.fillStyle="#2a2c31";ctx.fillRect(-len/2+.3,-dep/2,len-.6,dep*.55);
    ctx.fillStyle=garage.color;ctx.fillRect(-len/2+.3,-dep/2,len-.6,.7);
    ctx.fillRect(-len/2+.3,-dep/2,.5,dep*.55);ctx.fillRect(len/2-.8,-dep/2,.5,dep*.55);
    // Team-coloured roof panel.
    ctx.globalAlpha=.85;ctx.fillRect(-len/2+.6,dep*.12,len-1.2,dep*.28);
    ctx.restore();
  }
}

function drawStands(ctx,world){
  for(const stand of world.stands){
    const L=stand.lengthM,D=stand.depthM;
    ctx.save();
    ctx.translate(stand.x,stand.y);ctx.rotate(stand.heading);
    // Rows rise away from the track: f = +1 when the track is on the -v side.
    const f=stand.facing>0?1:-1;
    ctx.scale(1,-f);
    ctx.fillStyle="rgba(0,0,0,.35)";ctx.fillRect(-L/2+1.5,-D/2+1.5,L,D);
    // Concrete terracing with seat rows and a speckled crowd.
    ctx.fillStyle="#8c8a84";ctx.fillRect(-L/2,-D/2,L,D);
    const rnd=seededRandom(stand.crowdSeed||1);
    const crowd=["#e5e7eb","#1f2937","#b91c1c","#1d4ed8","#facc15","#f97316","#16a34a","#f472b6","#7c2d12"];
    for(let r=0;r<9;r+=1){
      const y=-D/2+1+r*1.25;
      ctx.fillStyle=r%2?"#7b7973":"#9a9892";ctx.fillRect(-L/2+.8,y,L-1.6,1.1);
      for(let x=-L/2+1;x<L/2-1;x+=.75){
        if(rnd()<.32)continue;
        ctx.fillStyle=crowd[Math.floor(rnd()*crowd.length)];
        ctx.fillRect(x,y+.2,.55,.6);
      }
    }
    // Stairs and roof canopy over the back rows.
    ctx.fillStyle="#d8d6cf";
    for(let x=-L/2+L/6;x<L/2;x+=L/6)ctx.fillRect(x-.4,-D/2+.8,.8,11.4);
    ctx.fillStyle="rgba(235,234,228,.92)";ctx.fillRect(-L/2-.5,-D/2+8.2,L+1,D-8.2);
    ctx.fillStyle="rgba(0,0,0,.12)";
    for(let x=-L/2;x<L/2;x+=4)ctx.fillRect(x,-D/2+8.2,.25,D-8.2);
    ctx.restore();
  }
}

function pointInPolygon(x,y,poly){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i,i+=1){
    const [xi,yi]=poly[i],[xj,yj]=poly[j];
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/((yj-yi)||1e-9)+xi))inside=!inside;
  }
  return inside;
}

// Neighbourhoods: a street grid of blocks filled with small houses (city) or
// sparser houses with gardens (suburb). Parks get lighter lawn and paths.
function drawUrban(ctx,world,view,tex){
  const roofs=["#a4513a","#b9654a","#8e8a84","#c9c5bb","#9c4a33","#7d7973","#d4cfc4","#b3714f"];
  for(const area of world.urban||[]){
    let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
    for(const [x,y] of area.points){if(x<minX)minX=x;if(y<minY)minY=y;if(x>maxX)maxX=x;if(y>maxY)maxY=y;}
    if(maxX<view.x||minX>view.x+view.w||maxY<view.y||minY>view.y+view.h)continue;
    ctx.save();
    tracePath(ctx,area.points,true);
    ctx.clip();
    if(area.kind==="park"){
      ctx.fillStyle="rgba(150,190,90,.25)";
      ctx.fillRect(minX,minY,maxX-minX,maxY-minY);
      ctx.restore();
      continue;
    }
    const city=area.kind==="city";
    const blockW=city?96:120,blockH=city?74:96,street=city?11:12;
    ctx.fillStyle=city?"#8d8a83":"#94918a";
    ctx.fillRect(Math.max(minX,view.x-blockW),Math.max(minY,view.y-blockH),Math.min(maxX,view.x+view.w+blockW)-Math.max(minX,view.x-blockW),Math.min(maxY,view.y+view.h+blockH)-Math.max(minY,view.y-blockH));
    const x0=Math.floor(Math.max(minX,view.x-blockW)/blockW)*blockW;
    const y0=Math.floor(Math.max(minY,view.y-blockH)/blockH)*blockH;
    for(let bx=x0;bx<Math.min(maxX,view.x+view.w+blockW);bx+=blockW){
      for(let by=y0;by<Math.min(maxY,view.y+view.h+blockH);by+=blockH){
        const rnd=seededRandom(Math.abs(Math.floor(bx*7.31+by*13.7))+11);
        const ix=bx+street/2,iy=by+street/2,iw=blockW-street,ih=blockH-street;
        ctx.fillStyle=city?"#a7a89a":"#7f9150";
        ctx.fillRect(ix,iy,iw,ih);
        if(!city&&rnd()<.25)continue;               // some empty lots
        // Houses along the block perimeter, gardens inside.
        const lot=city?9:13;
        const depth=city?14:12;
        for(const side of [0,1]){
          for(let u=0;u<iw-lot*.6;u+=lot+(city?0:3)){
            if(rnd()<(city?.08:.3))continue;
            const w=lot-1-rnd()*2,d=depth-rnd()*4;
            const hx=ix+u+.5,hy=side?iy+ih-d-.5:iy+.5;
            ctx.fillStyle="rgba(0,0,0,.25)";ctx.fillRect(hx+.8,hy+.8,w,d);
            ctx.fillStyle=roofs[Math.floor(rnd()*roofs.length)];ctx.fillRect(hx,hy,w,d);
            ctx.fillStyle="rgba(0,0,0,.12)";ctx.fillRect(hx,hy+d/2-.2,w,.4);
          }
        }
        // Back gardens with the odd tree.
        ctx.fillStyle=city?"#8f9c62":"#7c9149";
        ctx.fillRect(ix+1,iy+depth+1,iw-2,Math.max(0,ih-2*depth-2));
        if(rnd()<.8){
          const tx=ix+8+rnd()*(iw-16),ty=iy+ih/2+(rnd()-.5)*(ih-2*depth);
          ctx.beginPath();ctx.arc(tx,ty,3+rnd()*2.5,0,Math.PI*2);ctx.fillStyle="#3d6a2c";ctx.fill();
        }
      }
    }
    ctx.restore();
  }
}

function drawCanals(ctx,world,tex){
  for(const canal of world.canals||[]){
    strokePath(ctx,canal.points,{width:canal.widthM+10,color:"#8e8a7a"});      // embankment
    strokePath(ctx,canal.points,{width:canal.widthM+3,color:"#5d6a46"});       // reeds
    strokePath(ctx,canal.points,{width:canal.widthM,color:worldPattern(ctx,tex.canal,60,20)});
    strokePath(ctx,canal.points,{width:canal.widthM*.5,color:"rgba(20,30,20,.18)"});
  }
}

function drawRoads(ctx,world){
  for(const road of world.roads||[]){
    const w=road.widthM;
    if(road.kind==="highway"){
      strokePath(ctx,road.points,{width:w+4,color:"#b9b6ad"});
      strokePath(ctx,road.points,{width:w,color:"#4c4e52"});
      strokePath(ctx,road.points,{width:w*.12,color:"#6f8f3e"});               // median
      for(const off of [-.27,.27]){
        const lane=offsetPolyline(road.points,off*w);
        strokePath(ctx,lane,{width:.25,color:"rgba(240,240,230,.8)",dash:[3,6],cap:"butt"});
      }
    }else if(road.kind==="avenue"){
      strokePath(ctx,road.points,{width:w+5,color:"#c2bfb5"});                 // sidewalks
      strokePath(ctx,road.points,{width:w,color:"#55575b"});
      strokePath(ctx,road.points,{width:1.6,color:"#7d9a48"});                 // median strip
    }else{
      strokePath(ctx,road.points,{width:w+2,color:"#b4b0a5"});
      strokePath(ctx,road.points,{width:w,color:"#5e6064"});
      strokePath(ctx,road.points,{width:.2,color:"rgba(240,240,230,.7)",dash:[3,5],cap:"butt"});
    }
  }
}

function offsetPolyline(points,offset){
  return points.map((point,index)=>{
    const a=points[Math.max(0,index-1)],b=points[Math.min(points.length-1,index+1)];
    const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy)||1;
    return [point[0]-dy/l*offset,point[1]+dx/l*offset];
  });
}

function drawFeaturesGround(ctx,world,tex){
  for(const f of world.features||[]){
    if(f.type==="dirt"){
      ctx.save();ctx.translate(f.x,f.y);ctx.rotate(f.heading);
      ctx.beginPath();ctx.ellipse(0,0,f.rx,f.ry,0,0,Math.PI*2);
      ctx.fillStyle=worldPattern(ctx,tex.dirt,40);ctx.globalAlpha=.85;ctx.filter="blur(1.5px)";ctx.fill();
      ctx.filter="none";ctx.globalAlpha=1;
      // A few worn tracks across the lot.
      ctx.strokeStyle="rgba(150,130,90,.7)";ctx.lineWidth=3;
      ctx.beginPath();ctx.ellipse(0,0,f.rx*.6,f.ry*.45,.4,0,Math.PI*1.4);ctx.stroke();
      ctx.restore();
    }else if(f.type==="oval"){
      ctx.save();ctx.translate(f.x,f.y);ctx.rotate(f.heading);
      const w=7;
      ctx.beginPath();ctx.ellipse(0,0,f.rx,f.ry,0,0,Math.PI*2);
      ctx.strokeStyle="rgba(0,0,0,.18)";ctx.lineWidth=w+2;ctx.stroke();
      ctx.strokeStyle=worldPattern(ctx,tex.dirt,30);ctx.lineWidth=w;ctx.stroke();
      ctx.strokeStyle="rgba(240,236,224,.8)";ctx.lineWidth=.35;
      ctx.beginPath();ctx.ellipse(0,0,f.rx+w/2,f.ry+w/2,0,0,Math.PI*2);ctx.stroke();
      ctx.beginPath();ctx.ellipse(0,0,f.rx-w/2,f.ry-w/2,0,0,Math.PI*2);ctx.stroke();
      ctx.restore();
    }
  }
}

function drawFeatureBuildings(ctx,world){
  for(const f of world.features||[]){
    if(f.type!=="building")continue;
    ctx.save();ctx.translate(f.x,f.y);ctx.rotate(f.heading);
    ctx.fillStyle="rgba(0,0,0,.33)";ctx.fillRect(-f.w/2+1.6,-f.h/2+1.6,f.w,f.h);
    ctx.fillStyle="#d9d7cf";ctx.fillRect(-f.w/2,-f.h/2,f.w,f.h);
    ctx.fillStyle="#c3c0b6";ctx.fillRect(-f.w/2,-.25,f.w,.5);
    ctx.strokeStyle="#7d7a71";ctx.lineWidth=.3;ctx.strokeRect(-f.w/2,-f.h/2,f.w,f.h);
    ctx.restore();
  }
}

function drawTrees(ctx,world,view){
  const visible=world.trees.filter((tree)=>inView(view,tree.x,tree.y,12));
  for(const tree of visible){
    ctx.beginPath();ctx.arc(tree.x+tree.r*.45,tree.y+tree.r*.55,tree.r*1.02,0,Math.PI*2);
    ctx.fillStyle=PALETTE.shadow;ctx.fill();
  }
  for(const tree of visible){
    ctx.beginPath();ctx.arc(tree.x,tree.y,tree.r,0,Math.PI*2);
    ctx.fillStyle=tree.tone<.5?PALETTE.treeDark:"#355f28";ctx.fill();
    ctx.beginPath();ctx.arc(tree.x-tree.r*.22,tree.y-tree.r*.25,tree.r*.68,0,Math.PI*2);
    ctx.fillStyle=PALETTE.treeMid;ctx.fill();
    ctx.beginPath();ctx.arc(tree.x-tree.r*.38,tree.y-tree.r*.42,tree.r*.32,0,Math.PI*2);
    ctx.fillStyle=PALETTE.treeLight;ctx.fill();
  }
}

function drawStartLine(ctx,world,{drawGrid=true}={}){
  const s=world.samples[world.startFinishIndex];
  ctx.save();
  ctx.translate(s.x,s.y);ctx.rotate(s.heading);
  const w=world.trackWidthM-.9;
  const cell=w/10;
  for(let row=0;row<2;row+=1){
    for(let col=0;col<10;col+=1){
      ctx.fillStyle=(row+col)%2?"#111":"#f5f5f5";
      ctx.fillRect(-cell+row*cell,-w/2+col*cell,cell,cell);
    }
  }
  ctx.restore();
  for(const slot of drawGrid?world.grid:[]){
    ctx.save();
    ctx.translate(slot.x,slot.y);ctx.rotate(slot.heading);
    ctx.strokeStyle="rgba(245,245,240,.85)";ctx.lineWidth=.22;
    ctx.beginPath();
    ctx.moveTo(2.6,-1.4);ctx.lineTo(2.6,1.4);
    ctx.moveTo(2.6,-1.4);ctx.lineTo(.8,-1.4);
    ctx.moveTo(2.6,1.4);ctx.lineTo(.8,1.4);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Paint the static world (no cars) into `ctx` for the world-space rectangle
 * `view` = {x,y,w,h} (metres) at `pxPerM` device pixels per metre.
 */
export function paintTrackWorld(ctx,world,view,pxPerM,{minTrackPx=0,drawGrid=true}={}){
  const tex=textures(world.palette);
  ctx.save();
  ctx.setTransform(pxPerM,0,0,pxPerM,-view.x*pxPerM,-view.y*pxPerM);
  drawGround(ctx,world,view,tex);
  drawUrban(ctx,world,view,tex);
  drawCanals(ctx,world,tex);
  drawRoads(ctx,world);
  drawWater(ctx,world,tex);
  drawFeaturesGround(ctx,world,tex);
  drawGravel(ctx,world,tex);
  drawPitBuildings(ctx,world,tex);
  drawPitLane(ctx,world,tex);
  drawBarriers(ctx,world);
  drawTrack(ctx,world,tex);
  drawKerbs(ctx,world);
  drawStartLine(ctx,world,{drawGrid});
  drawSectorBoards(ctx,world);
  drawStands(ctx,world);
  drawFeatureBuildings(ctx,world);
  drawTrees(ctx,world,view);
  // Zoomed far out the physical track is a hairline; overdraw a readable
  // ribbon so the circuit still reads in the overview.
  if(minTrackPx>0&&world.trackWidthM*pxPerM<minTrackPx){
    const w=minTrackPx/pxPerM;
    if(world.pit.lane.length>1)strokePath(ctx,world.pit.lane,{width:w*.6,color:"#5a5c61"});
    strokePath(ctx,world.centre,{width:w+1.6/pxPerM,color:"rgba(240,238,230,.85)",closed:true});
    strokePath(ctx,world.centre,{width:w,color:"#3d3f44",closed:true});
  }
  ctx.restore();
}

function drawSectorBoards(ctx,world){
  const colors=["#ef4444","#facc15","#22d3ee"];
  const boundaries=[world.startFinishIndex,...(world.sectorBoundaries||[])];
  boundaries.forEach((index,k)=>{
    if(k===0)return; // start line already drawn
    const s=world.samples[index];
    if(!s)return;
    ctx.save();
    ctx.translate(s.x,s.y);ctx.rotate(s.heading);
    // Thin painted line across the track and a marshal post with the sector colour.
    ctx.fillStyle="rgba(245,245,240,.55)";ctx.fillRect(-.15,-world.trackWidthM/2,.3,world.trackWidthM);
    const post=world.trackWidthM/2+5;
    ctx.fillStyle="#f4f1e8";ctx.fillRect(-1.6,post,3.2,2.4);
    ctx.fillStyle=colors[k%colors.length];ctx.fillRect(-1.2,post+.4,2.4,1.6);
    ctx.restore();
  });
}

export {PALETTE as RACE_VIEW_PALETTE};

export {textures as raceViewTextures, strokePath as raceViewStrokePath};
