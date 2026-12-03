// src/raceview/trackWorld.js
// Presentation-only world model for the race view.
//
// Converts a track package's canonical layout into a metric world and places
// procedural scenery around it (kerbs, gravel, barriers, pit complex, stands,
// trees). The layout itself is never modified: the centreline is the same
// racing line the engine uses (or the race view's track_geometry), only
// resampled for drawing.

import { buildClosedRacingLine } from "../domain/raceSplineV3.js";
import { simplifyClosedPolyline } from "../domain/trackSceneGeometry.js";

const TAU=Math.PI*2;
const finite=(value,fallback=0)=>{
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

export function seededRandom(seed=1){
  let state=(Math.floor(seed)%2147483647+2147483647)%2147483647||1;
  return ()=>(state=(state*16807)%2147483647)/2147483647;
}

function validPoints(points){
  return (Array.isArray(points)?points:[])
    .map((point)=>[Number(point?.[0]),Number(point?.[1])])
    .filter(([x,y])=>Number.isFinite(x)&&Number.isFinite(y));
}

function polylineLength(points,closed){
  let total=0;
  const count=closed?points.length:points.length-1;
  for(let index=0;index<count;index+=1){
    const a=points[index],b=points[(index+1)%points.length];
    total+=Math.hypot(b[0]-a[0],b[1]-a[1]);
  }
  return total;
}

// Centripetal Catmull-Rom through every source point, resampled at `spacing`.
function catmullRomResample(points,spacing,closed){
  const n=points.length;
  if(n<2)return points.slice();
  const get=(index)=>{
    if(closed)return points[(index%n+n)%n];
    return points[clamp(index,0,n-1)];
  };
  const dense=[];
  const segments=closed?n:n-1;
  for(let index=0;index<segments;index+=1){
    const p0=get(index-1),p1=get(index),p2=get(index+1),p3=get(index+2);
    const d01=Math.pow(Math.hypot(p1[0]-p0[0],p1[1]-p0[1]),.5)||1e-4;
    const d12=Math.pow(Math.hypot(p2[0]-p1[0],p2[1]-p1[1]),.5)||1e-4;
    const d23=Math.pow(Math.hypot(p3[0]-p2[0],p3[1]-p2[1]),.5)||1e-4;
    const steps=Math.max(2,Math.ceil(Math.hypot(p2[0]-p1[0],p2[1]-p1[1])/(spacing*.5)));
    for(let step=0;step<steps;step+=1){
      const t=step/steps;
      const point=[0,1].map((axis)=>{
        const m1=(p2[axis]-p1[axis]+d12*((p1[axis]-p0[axis])/d01-(p2[axis]-p0[axis])/(d01+d12)));
        const m2=(p2[axis]-p1[axis]+d12*((p3[axis]-p2[axis])/d23-(p3[axis]-p1[axis])/(d12+d23)));
        const t2=t*t,t3=t2*t;
        return (2*t3-3*t2+1)*p1[axis]+(t3-2*t2+t)*m1+(-2*t3+3*t2)*p2[axis]+(t3-t2)*m2;
      });
      dense.push(point);
    }
  }
  if(!closed)dense.push(points[n-1]);
  // Uniform resample along arc length.
  const out=[dense[0]];
  let carry=0;
  const limit=closed?dense.length:dense.length-1;
  for(let index=0;index<limit;index+=1){
    const a=dense[index],b=dense[(index+1)%dense.length];
    const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
    let position=spacing-carry;
    while(position<=length){
      const t=position/length;
      out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
      position+=spacing;
    }
    carry=length-(position-spacing);
  }
  if(closed&&out.length>2){
    const first=out[0],last=out.at(-1);
    if(Math.hypot(first[0]-last[0],first[1]-last[1])<spacing*.5)out.pop();
  }
  return out;
}

// Moving-average smoothing for open polylines (endpoints stay fixed). Used
// for the hand-traced pit lane, whose trace jitter would otherwise show.
function smoothOpen(points,window){
  if(points.length<5||window<1)return points;
  return points.map((point,index)=>{
    const reach=Math.min(window,index,points.length-1-index);
    if(reach<1)return point;
    let x=0,y=0;
    for(let k=-reach;k<=reach;k+=1){x+=points[index+k][0];y+=points[index+k][1];}
    return [x/(2*reach+1),y/(2*reach+1)];
  });
}

function frames(points,closed){
  const n=points.length;
  return points.map((point,index)=>{
    const prev=closed?points[(index-1+n)%n]:points[Math.max(0,index-1)];
    const next=closed?points[(index+1)%n]:points[Math.min(n-1,index+1)];
    const dx=next[0]-prev[0],dy=next[1]-prev[1];
    const length=Math.hypot(dx,dy)||1;
    const tx=dx/length,ty=dy/length;
    return {x:point[0],y:point[1],tx,ty,nx:-ty,ny:tx,heading:Math.atan2(ty,tx)};
  });
}

function signedCurvature(samples,spacing,windowM=24){
  const n=samples.length;
  const half=Math.max(1,Math.round(windowM/spacing/2));
  const raw=samples.map((_,index)=>{
    const a=samples[(index-half+n)%n].heading;
    const b=samples[(index+half)%n].heading;
    let delta=b-a;
    while(delta>Math.PI)delta-=TAU;
    while(delta<-Math.PI)delta+=TAU;
    return delta/(2*half*spacing);
  });
  const smooth=Math.max(1,Math.round(12/spacing));
  return raw.map((_,index)=>{
    let sum=0;
    for(let k=-smooth;k<=smooth;k+=1)sum+=raw[(index+k+n)%n];
    return sum/(2*smooth+1);
  });
}

function detectCorners(curvature,spacing){
  const n=curvature.length;
  const threshold=1/220; // radius below ~220 m counts as a corner
  const marks=curvature.map((value)=>Math.abs(value)>threshold);
  // Rotate so we start outside a corner.
  let start=marks.findIndex((value)=>!value);
  if(start<0)start=0;
  const runs=[];
  let current=null;
  for(let step=0;step<n;step+=1){
    const index=(start+step)%n;
    if(marks[index]){
      const sign=Math.sign(curvature[index]);
      if(current&&current.sign===sign){
        current.end=step;
      }else{
        if(current)runs.push(current);
        current={start:step,end:step,sign};
      }
    }else if(current){
      runs.push(current);
      current=null;
    }
  }
  if(current)runs.push(current);
  const minSamples=Math.max(2,Math.round(14/spacing));
  return runs
    .filter((run)=>run.end-run.start>=minSamples)
    .map((run)=>{
      let apex=run.start,peak=0;
      for(let step=run.start;step<=run.end;step+=1){
        const value=Math.abs(curvature[(start+step)%n]);
        if(value>peak){peak=value;apex=step;}
      }
      return {
        startIndex:(start+run.start)%n,
        endIndex:(start+run.end)%n,
        apexIndex:(start+apex)%n,
        lengthSamples:run.end-run.start+1,
        sign:run.sign,
        minRadiusM:1/Math.max(peak,1e-6),
      };
    });
}

function boundsOf(points){
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const [x,y] of points){
    if(x<minX)minX=x;if(y<minY)minY=y;if(x>maxX)maxX=x;if(y>maxY)maxY=y;
  }
  return {minX,minY,maxX,maxY};
}

// Spatial hash of the centreline for distance queries during placement.
function distanceField(points,cell=40){
  const grid=new Map();
  const key=(x,y)=>`${Math.floor(x/cell)}:${Math.floor(y/cell)}`;
  for(const point of points){
    const k=key(point[0],point[1]);
    if(!grid.has(k))grid.set(k,[]);
    grid.get(k).push(point);
  }
  return (x,y,maxSearch=6)=>{
    const cx=Math.floor(x/cell),cy=Math.floor(y/cell);
    let best=Infinity;
    for(let radius=0;radius<=maxSearch;radius+=1){
      for(let gx=cx-radius;gx<=cx+radius;gx+=1){
        for(let gy=cy-radius;gy<=cy+radius;gy+=1){
          if(Math.max(Math.abs(gx-cx),Math.abs(gy-cy))!==radius)continue;
          for(const point of grid.get(`${gx}:${gy}`)||[]){
            const d=Math.hypot(point[0]-x,point[1]-y);
            if(d<best)best=d;
          }
        }
      }
      if(best<(radius)*cell)break;
    }
    return best;
  };
}

function rangeIndices(startIndex,endIndex,n){
  const out=[];
  let index=startIndex;
  for(let guard=0;guard<=n;guard+=1){
    out.push(index);
    if(index===endIndex)break;
    index=(index+1)%n;
  }
  return out;
}

function offsetPath(samples,indices,offsetFn){
  return indices.map((index,order)=>{
    const s=samples[index];
    const offset=offsetFn(order,indices.length,index);
    return [s.x+s.nx*offset,s.y+s.ny*offset];
  });
}

function nearestSampleIndex(samples,x,y){
  let best=0,bestD=Infinity;
  for(let index=0;index<samples.length;index+=1){
    const d=(samples[index].x-x)**2+(samples[index].y-y)**2;
    if(d<bestD){bestD=d;best=index;}
  }
  return best;
}

function rectFootprint(cx,cy,heading,length,depth){
  const c=Math.cos(heading),s=Math.sin(heading);
  const hl=length/2,hd=depth/2;
  return [[-hl,-hd],[hl,-hd],[hl,hd],[-hl,hd]].map(([u,v])=>[cx+u*c-v*s,cy+u*s+v*c]);
}

// Same construction the race engine uses for its canonical racing line
// (TrackModel), so scenery lines up exactly with where the cars are drawn.
export function canonicalRacingLinePoints(points){
  const source=validPoints(points);
  if(source.length<3)return source;
  const anchors=simplifyClosedPolyline(source,1.25);
  const line=buildClosedRacingLine(anchors.length>=3?anchors:source,{
    samplesPerSegment:6,
    parameterization:"centripetal",
    preserveStraights:true,
    straightSourcePoints:source,
  });
  return validPoints(line?.points);
}

function linearResampleClosed(points,spacing){
  const out=[];
  const total=polylineLength(points,true);
  const count=Math.max(8,Math.round(total/spacing));
  const step=total/count;
  let segment=0,segStart=0;
  const segLen=(i)=>{const a=points[i],b=points[(i+1)%points.length];return Math.hypot(b[0]-a[0],b[1]-a[1]);};
  for(let k=0;k<count;k+=1){
    const d=k*step;
    while(segStart+segLen(segment)<d&&segment<points.length-1){segStart+=segLen(segment);segment+=1;}
    const a=points[segment],b=points[(segment+1)%points.length];
    const t=clamp((d-segStart)/(segLen(segment)||1),0,1);
    out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
  }
  return out;
}

/**
 * Build the presentation world for a track package.
 * @param {object} pkg  f1track package (functional.points, pit_lane_points, intelligence, lap_length_km)
 * @param {object} opts {trackWidthM, seed, teams:[{id,color}], linePoints}
 *   linePoints: the race view's canonical racing line (view.track_geometry.points);
 *   built from the package when omitted.
 */
export function buildTrackWorld(pkg,{trackWidthM=12.5,seed=1980,teams=[],linePoints=null,lapLengthM:lapOverride=null,scenery=null,pitLanePoints=null,intelligence:intelligenceOverride=null}={}){
  const line=validPoints(linePoints).length>=3?validPoints(linePoints):canonicalRacingLinePoints(pkg?.functional?.points);
  if(line.length<3)return null;
  const unitsLength=polylineLength(line,true);
  const lapLengthM=finite(lapOverride,0)||finite(pkg?.lap_length_km,0)*1000||unitsLength;
  const scale=lapLengthM/Math.max(1,unitsLength);
  const toMetres=(points)=>points.map(([x,y])=>[x*scale,y*scale]);

  const spacing=2;
  const centre=linearResampleClosed(toMetres(line),spacing);
  const samples=frames(centre,true);
  const curvature=signedCurvature(samples,spacing);
  samples.forEach((sample,index)=>{sample.curvature=curvature[index];});
  {
    const n0=samples.length,win=Math.round(40/spacing);
    samples.forEach((sample,index)=>{
      let sum=0;
      for(let k=-win;k<=win;k+=1)sum+=curvature[(index+k+n0)%n0];
      const mean=sum/(2*win+1);
      sample.lineBias=Math.abs(mean)<1/900?0:clamp(mean*160,-1,1);
    });
  }
  const n=samples.length;
  const halfWidth=trackWidthM/2;

  const intelligence=intelligenceOverride||pkg?.intelligence||{};
  const sfIndex=Math.round(clamp(finite(intelligence.start_finish_progress,0),0,1)*n)%n;
  const raceDirectionSign=1;
  const rnd=seededRandom(seed);
  const distToTrack=distanceField(centre);
  const pitWidth=9;

  // ---------------------------------------------------------------- pit lane
  // The traced pit lane stops short of the circuit. Add smooth entry/exit
  // connectors (cubic Béziers) that leave and rejoin the track along its
  // tangent, so cars visibly peel off and merge back.
  const pitSource=validPoints(pitLanePoints).length>=2?validPoints(pitLanePoints):validPoints(pkg?.functional?.pit_lane_points);
  let pitCentre=pitSource.length>=2?smoothOpen(catmullRomResample(toMetres(pitSource),spacing,false),Math.round(50/spacing)):[];
  let pitSide=1;
  let entryPoints=0,exitPoints=0;
  if(pitCentre.length>6){
    const mid=pitCentre[Math.floor(pitCentre.length/2)];
    const near=samples[nearestSampleIndex(samples,mid[0],mid[1])];
    pitSide=Math.sign((mid[0]-near.x)*near.nx+(mid[1]-near.y)*near.ny)||1;
    const bezier=(p0,p1,p2,p3)=>{
      const length=Math.hypot(p3[0]-p0[0],p3[1]-p0[1])+Math.hypot(p1[0]-p0[0],p1[1]-p0[1]);
      const steps=Math.max(6,Math.ceil(length/spacing));
      return Array.from({length:steps+1},(_,k)=>{
        const t=k/steps,u=1-t;
        return [0,1].map((axis)=>u*u*u*p0[axis]+3*u*u*t*p1[axis]+3*u*t*t*p2[axis]+t*t*t*p3[axis]);
      });
    };
    const unit=(a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],l=Math.hypot(dx,dy)||1;return [dx/l,dy/l];};
    const laneOffset=pitSide*(halfWidth-pitWidth/2+1.2);
    const trackPoint=(index)=>{const t=samples[(index%n+n)%n];return [t.x+t.nx*laneOffset,t.y+t.ny*laneOffset,t.tx,t.ty];};
    // Entry (first traced point): join from a track point upstream.
    {
      const p=pitCentre[0];
      const dir=unit(pitCentre[0],pitCentre[Math.min(6,pitCentre.length-1)]);
      const j=nearestSampleIndex(samples,p[0],p[1]);
      const gap=Math.hypot(p[0]-samples[j].x,p[1]-samples[j].y);
      // Leave the track far enough upstream that the lane only ever moves
      // forward (no hook), but no further than needed.
      let back=Math.round(clamp(gap*2.5,24,60)/spacing);
      for(let guard=0;guard<80;guard+=1){
        const [qx,qy,qtx,qty]=trackPoint(j-back);
        if((p[0]-qx)*qtx+(p[1]-qy)*qty>Math.max(18,gap*1.6))break;
        back+=3;
      }
      const [mx,my,tx,ty]=trackPoint(j-back);
      const d=Math.hypot(p[0]-mx,p[1]-my);
      const curve=bezier([mx,my],[mx+tx*d*.45,my+ty*d*.45],[p[0]-dir[0]*d*.35,p[1]-dir[1]*d*.35],p);
      entryPoints=curve.length-1;
      pitCentre=[...curve.slice(0,-1),...pitCentre];
    }
    // Exit (last traced point): rejoin a track point downstream.
    {
      const p=pitCentre.at(-1);
      const dir=unit(pitCentre[Math.max(0,pitCentre.length-7)],p);
      const j=nearestSampleIndex(samples,p[0],p[1]);
      const gap=Math.hypot(p[0]-samples[j].x,p[1]-samples[j].y);
      let ahead=Math.round(clamp(gap*2.5,24,60)/spacing);
      for(let guard=0;guard<80;guard+=1){
        const [qx,qy,qtx,qty]=trackPoint(j+ahead);
        if((qx-p[0])*qtx+(qy-p[1])*qty>Math.max(18,gap*1.6))break;
        ahead+=3;
      }
      const [mx,my,tx,ty]=trackPoint(j+ahead);
      const d=Math.hypot(p[0]-mx,p[1]-my);
      const curve=bezier(p,[p[0]+dir[0]*d*.35,p[1]+dir[1]*d*.35],[mx-tx*d*.45,my-ty*d*.45],[mx,my]);
      exitPoints=curve.length-1;
      pitCentre=[...pitCentre,...curve.slice(1)];
    }
  }
  const pitSamples=pitCentre.length>=2?frames(pitCentre,false):[];
  const pitCumulative=[0];
  for(let index=1;index<pitCentre.length;index+=1){
    const a=pitCentre[index-1],b=pitCentre[index];
    pitCumulative.push(pitCumulative[index-1]+Math.hypot(b[0]-a[0],b[1]-a[1]));
  }
  const distToPit=pitCentre.length?distanceField(pitCentre):()=>Infinity;

  // ------------------------------------------------------------ pit complex
  // One tidy block: garages open straight onto the pit lane, the building
  // sits directly behind them and the paddock (team trucks + motorhomes in
  // neat rows) behind the building.
  const pit={
    lane:pitCentre,samples:pitSamples,widthM:pitWidth,garages:[],building:null,paddock:null,trucks:[],motorhomes:[],parking:[],awaySign:1,
    cumulative:pitCumulative,
    lengthM:pitCumulative.at(-1)||0,
    tracedStartM:pitCumulative[Math.min(entryPoints,pitCumulative.length-1)]||0,
    tracedEndM:pitCumulative[Math.max(0,pitCumulative.length-1-exitPoints)]||0,
  };
  const teamList=teams.length?teams:Array.from({length:10},(_,index)=>({id:`team_${index}`,color:"#64748b"}));
  if(pitSamples.length>8){
    // Straightest stretch of the pit lane (between the connectors).
    const from=Math.floor(pitSamples.length*.3),to=Math.floor(pitSamples.length*.72);
    const a=pitSamples[from],b=pitSamples[to],midSample=pitSamples[Math.floor((from+to)/2)];
    const nearest=samples[nearestSampleIndex(samples,midSample.x,midSample.y)];
    const awaySign=Math.sign((midSample.x-nearest.x)*midSample.nx+(midSample.y-nearest.y)*midSample.ny)||1;
    pit.awaySign=awaySign;
    const heading=Math.atan2(b.y-a.y,b.x-a.x);
    const c=Math.cos(heading),sn=Math.sin(heading);
    // Building axis normal pointing away from the lane.
    const awayDot=(-sn)*(midSample.x-nearest.x)+c*(midSample.y-nearest.y);
    const anx=-sn*(Math.sign(awayDot)||1),any=c*(Math.sign(awayDot)||1);
    const length=Math.hypot(b.x-a.x,b.y-a.y);
    const cx=(a.x+b.x)/2,cy=(a.y+b.y)/2;
    const at=(u,v)=>[cx+c*u+anx*v,cy+sn*u+any*v];
    const lane=pitWidth/2;
    const buildingDepth=20,garageDepth=12;
    const [bx,by]=at(0,lane+1+buildingDepth/2);
    pit.building={x:bx,y:by,heading,lengthM:length,depthM:buildingDepth,footprint:rectFootprint(bx,by,heading,length,buildingDepth),awayX:anx,awayY:any};
    const slotLen=length/teamList.length;
    teamList.forEach((team,slot)=>{
      const u=-length/2+(slot+.5)*slotLen;
      const [gx,gy]=at(u,lane+1+garageDepth/2);
      const laneSample=pitSamples[nearestSampleIndex(pitSamples,gx,gy)];
      pit.garages.push({
        teamId:team.id,color:team.color,x:gx,y:gy,heading,lengthM:slotLen-1,depthM:garageDepth,
        boxX:laneSample.x+laneSample.nx*awaySign*(pitWidth*.2),
        boxY:laneSample.y+laneSample.ny*awaySign*(pitWidth*.2),
        boxHeading:laneSample.heading,
        boxS:pitCumulative[nearestSampleIndex(pitSamples,gx,gy)]||0,
      });
    });
    const paddockDepth=44;
    const [px,py]=at(0,lane+1+buildingDepth+2+paddockDepth/2);
    pit.paddock={x:px,y:py,heading,lengthM:length,depthM:paddockDepth,footprint:rectFootprint(px,py,heading,length,paddockDepth)};
    teamList.forEach((team,slot)=>{
      const u=-length/2+(slot+.5)*slotLen;
      const [tx,ty]=at(u,lane+1+buildingDepth+2+11);
      pit.trucks.push({x:tx,y:ty,heading:heading+Math.PI/2,color:team.color});
      const [mx,my]=at(u,lane+1+buildingDepth+2+31);
      pit.motorhomes.push({x:mx,y:my,heading:heading+Math.PI/2,color:team.color});
    });
  }

  // Grid slots behind the start line.
  const grid=[];
  for(let slot=0;slot<26;slot+=1){
    const back=Math.round((10+slot*8)/spacing);
    const index=(sfIndex-back+n*4)%n;
    const s=samples[index];
    const side=slot%2===0?-1:1;
    grid.push({x:s.x+s.nx*side*halfWidth*.42,y:s.y+s.ny*side*halfWidth*.42,heading:s.heading});
  }

  const blocked=[];
  const pushBlock=(footprint,pad=4)=>{
    const b=boundsOf(footprint);
    blocked.push({minX:b.minX-pad,minY:b.minY-pad,maxX:b.maxX+pad,maxY:b.maxY+pad});
  };
  if(pit.building)pushBlock(pit.building.footprint,6);
  if(pit.paddock)pushBlock(pit.paddock.footprint,6);
  const isBlocked=(x,y)=>blocked.some((b)=>x>=b.minX&&x<=b.maxX&&y>=b.minY&&y<=b.maxY);

  // ---------------------------------------------------------------- corners
  const corners=detectCorners(curvature,spacing).map((corner)=>({
    ...corner,
    severity:clamp(120/corner.minRadiusM,0.25,2.2),
  }));

  const kerbs=[];
  for(const corner of corners){
    const inside=corner.sign; // curvature vector points to +n * sign
    const apex=corner.apexIndex;
    const kerbHalf=Math.round(clamp(18+corner.severity*14,18,48)/spacing);
    kerbs.push({side:inside,path:offsetPath(samples,rangeIndices((apex-kerbHalf+n)%n,(apex+kerbHalf)%n,n),()=>inside*(halfWidth+.55)),widthM:1.1});
    const exitLen=Math.round(clamp(20+corner.severity*16,20,55)/spacing);
    kerbs.push({side:-inside,path:offsetPath(samples,rangeIndices(apex,(apex+exitLen)%n,n),()=>-inside*(halfWidth+.55)),widthM:1.1});
  }

  // Run-off zones: one per corner, merged when consecutive corners turn the
  // same way and their zones touch (e.g. a double-apex like Salotto).
  const zones=corners
    .map((corner)=>({
      sign:corner.sign,
      apex:corner.apexIndex,
      start:corner.apexIndex-Math.round(clamp(30+corner.severity*20,30,90)/spacing),
      end:corner.apexIndex+Math.round(clamp(50+corner.severity*40,50,160)/spacing),
      severity:corner.severity,
    }))
    .sort((p,q)=>p.apex-q.apex);
  const merged=[];
  for(const zone of zones){
    const last=merged.at(-1);
    if(last&&last.sign===zone.sign&&zone.start<=last.end+Math.round(20/spacing)){
      last.end=Math.max(last.end,zone.end);
      last.severity=Math.max(last.severity,zone.severity);
    }else merged.push({...zone});
  }

  const gravel=[];
  const barriers=[];
  const verge=3.5;
  // Run-off style: by default every corner gets a gravel trap. A scenery file
  // can switch a circuit to grass run-off with armco, keeping gravel only on
  // the sharpest corners (period-correct for many 1970s/80s venues).
  const runoff=scenery?.runoff||{};
  const grassRunoff=runoff.default==="grass";
  const gravelMinSeverity=finite(runoff.gravelMinSeverity,Infinity);
  for(const zone of merged){
    const isGravel=!grassRunoff||zone.severity>=gravelMinSeverity;
    const indices=[];
    for(let k=zone.start;k<=zone.end;k+=1)indices.push((k%n+n)%n);
    const outer=-zone.sign;
    const depth=isGravel?clamp(16+zone.severity*16,16,48):clamp(10+zone.severity*6,10,18);
    const count=indices.length;
    // Never run into another part of the circuit, the pit lane or buildings.
    const free=indices.map((index,order)=>{
      const t=order/(count-1||1);
      const wanted=Math.max(2,depth*Math.sin(Math.PI*clamp(t*1.1-.05,0,1)));
      const sample=samples[index];
      let reach=0;
      for(let d=2;d<=wanted;d+=2){
        const off=halfWidth+verge+d;
        const x=sample.x+sample.nx*outer*off,y=sample.y+sample.ny*outer*off;
        const other=distToTrack(x,y);
        if(other<off-1&&other<halfWidth+9)break;
        if(distToPit(x,y)<pitWidth/2+6)break;
        if(isBlocked(x,y))break;
        reach=d;
      }
      return reach;
    });
    const floor=free.map((_,k)=>{
      let m=Infinity;
      for(let j=-3;j<=3;j+=1){const v=free[clamp(k+j,0,count-1)];if(v<m)m=v;}
      return m;
    });
    const reach=floor.map((_,k)=>{
      let sum=0;
      for(let j=-6;j<=6;j+=1)sum+=floor[clamp(k+j,0,count-1)];
      return Math.min(free[k],sum/13);
    });
    // Split into continuous pieces where the trap is at least 3 m deep, so
    // there are no thin gravel "tails" squeezed between track sections.
    let piece=[];
    const flushPiece=()=>{
      if(piece.length>=6&&!isGravel){
        // Grass run-off: armco rail at the edge of the free space.
        const rail=piece.map(({index,r})=>{const q=samples[index];const off=halfWidth+verge+r;return [q.x+q.nx*outer*off,q.y+q.ny*outer*off];});
        barriers.push({kind:"armco",path:rail,widthM:.6});
      }else if(piece.length>=6){
        gravel.push({
          outerSide:outer,
          inner:piece.map(({index})=>{const q=samples[index];return [q.x+q.nx*outer*(halfWidth+verge),q.y+q.ny*outer*(halfWidth+verge)];}),
          outer:piece.map(({index,r})=>{const q=samples[index];const off=halfWidth+verge+r;return [q.x+q.nx*outer*off,q.y+q.ny*outer*off];}),
        });
        const run=piece.filter(({r})=>r>=8).map(({index,r})=>{const q=samples[index];const off=halfWidth+verge+r+3;return [q.x+q.nx*outer*off,q.y+q.ny*outer*off];});
        if(run.length>=6)barriers.push({kind:"tyres",path:run,widthM:1.6});
      }
      piece=[];
    };
    indices.forEach((index,order)=>{
      if(reach[order]<3){flushPiece();return;}
      piece.push({index,r:reach[order]});
    });
    flushPiece();
  }

  // ------------------------------------------------------------- grandstands
  const stands=[];
  const env=pkg?.race_view?.environment||{};
  const gravelZones=gravel.map((zone)=>boundsOf([...zone.inner,...zone.outer]));
  const inGravel=(x,y)=>gravelZones.some((b)=>x>=b.minX&&x<=b.maxX&&y>=b.minY&&y<=b.maxY);
  const standDepth=16;
  const addStand=(index,side,lengthM)=>{
    const s=samples[(index%n+n)%n];
    const off=side*(halfWidth+14+standDepth/2);
    const x=s.x+s.nx*off,y=s.y+s.ny*off;
    if(inGravel(x,y)||isBlocked(x,y)||distToPit(x,y)<20)return false;
    const footprint=rectFootprint(x,y,s.heading,lengthM,standDepth);
    stands.push({x,y,heading:s.heading,lengthM,depthM:standDepth,facing:-side,footprint,
      crowdSeed:Math.floor(rnd()*1e6)});
    pushBlock(footprint,6);
    return true;
  };
  const authoredStands=Array.isArray(scenery?.stands)?scenery.stands:[];
  if(authoredStands.length){
    for(const spec of authoredStands){
      const [ux,uy]=[Number(spec?.at?.[0]),Number(spec?.at?.[1])];
      if(!Number.isFinite(ux)||!Number.isFinite(uy))continue;
      const x=ux*scale,y=uy*scale;
      const index=nearestSampleIndex(samples,x,y);
      const s=samples[index];
      const side=Math.sign((x-s.x)*s.nx+(y-s.y)*s.ny)||1;
      addStand(index,side,finite(spec.lengthM,80));
    }
  }else{
    const standProgress=Array.isArray(env.grandstand_progress)?env.grandstand_progress:[.06,.31,.56,.82];
    const standSides=Array.isArray(env.grandstand_side)?env.grandstand_side:[1,-1,1,-1];
    const specs=[{progress:(sfIndex/n+.985)%1,side:-pitSide,length:110}];
    standProgress.forEach((progress,index)=>specs.push({progress:finite(progress,0),side:Math.sign(standSides[index]||1),length:70}));
    for(const spec of specs){
      const index=Math.round(((spec.progress%1)+1)%1*n)%n;
      for(let shift=0;shift<n;shift+=Math.round(10/spacing)){
        if(Math.abs(samples[(index+shift)%n].curvature)<1/400&&addStand(index+shift,spec.side,spec.length))break;
      }
    }
  }

  // --------------------------------------------------------------- landmarks
  const features=[];
  for(const feature of Array.isArray(scenery?.features)?scenery.features:[]){
    const [ux,uy]=[Number(feature?.center?.[0]),Number(feature?.center?.[1])];
    if(!Number.isFinite(ux)||!Number.isFinite(uy))continue;
    const item={
      type:feature.type,id:feature.id,x:ux*scale,y:uy*scale,
      rx:finite(feature.rx,0)*scale,ry:finite(feature.ry,0)*scale,
      w:finite(feature.w,0)*scale,h:finite(feature.h,0)*scale,
      heading:finite(feature.headingDeg,0)*Math.PI/180,
    };
    features.push(item);
    const halfX=Math.max(item.rx,item.w/2),halfY=Math.max(item.ry,item.h/2);
    blocked.push({minX:item.x-halfX-6,minY:item.y-halfY-6,maxX:item.x+halfX+6,maxY:item.y+halfY+6});
  }

  // ------------------------------------------------------------------- water
  // Authored water bodies (track-specific scenery files). Points closer to the
  // circuit than a safe bank distance are pushed outwards so the shore never
  // touches the asphalt, kerbs or gravel.
  const water=[];
  for(const body of Array.isArray(scenery?.water)?scenery.water:[]){
    const poly=toMetres(validPoints(body?.points));
    if(poly.length<3)continue;
    const bank=halfWidth+16;
    const adjusted=poly.map(([x,y])=>{
      let px=x,py=y;
      for(let iter=0;iter<6;iter+=1){
        const d=distToTrack(px,py);
        if(d>=bank)break;
        const k=samples[nearestSampleIndex(samples,px,py)];
        const dx=px-k.x,dy=py-k.y,l=Math.hypot(dx,dy)||1;
        px=k.x+dx/l*bank;py=k.y+dy/l*bank;
      }
      return [px,py];
    });
    // Chaikin smoothing removes the stair-steps left by the traced outline.
    let smooth=adjusted;
    for(let pass=0;pass<3;pass+=1){
      const next=[];
      for(let i=0;i<smooth.length;i+=1){
        const a=smooth[i],b=smooth[(i+1)%smooth.length];
        next.push([a[0]*.75+b[0]*.25,a[1]*.75+b[1]*.25],[a[0]*.25+b[0]*.75,a[1]*.25+b[1]*.75]);
      }
      smooth=next;
    }
    water.push({id:body.id||"water",points:smooth,bounds:boundsOf(smooth)});
  }
  const inPolygon=(x,y,poly)=>{
    let inside=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i,i+=1){
      const [xi,yi]=poly[i],[xj,yj]=poly[j];
      if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/((yj-yi)||1e-9)+xi))inside=!inside;
    }
    return inside;
  };
  const inWater=(x,y,pad=0)=>water.some((body)=>x>=body.bounds.minX-pad&&x<=body.bounds.maxX+pad&&y>=body.bounds.minY-pad&&y<=body.bounds.maxY+pad&&inPolygon(x,y,body.points));

  // ------------------------------------------------------------------- trees
  const all=[...centre];
  const box=boundsOf(all);
  const margin=180;
  const authoredBounds=Array.isArray(scenery?.boundsM)&&scenery.boundsM.length===4?scenery.boundsM.map(Number):null;
  const worldBounds=authoredBounds&&authoredBounds.every(Number.isFinite)
    ?{minX:authoredBounds[0],minY:authoredBounds[1],maxX:authoredBounds[2],maxY:authoredBounds[3]}
    :{minX:box.minX-margin,minY:box.minY-margin,maxX:box.maxX+margin,maxY:box.maxY+margin};

  // Surroundings (avenues, canals, neighbourhoods, tree belts) in metres.
  const toM=(points)=>toMetres(validPoints(points));
  const roads=(Array.isArray(scenery?.roads)?scenery.roads:[]).map((road)=>({id:road.id,kind:road.kind||"street",widthM:finite(road.widthM,10),points:toM(road.points)})).filter((road)=>road.points.length>=2);
  const canals=(Array.isArray(scenery?.canals)?scenery.canals:[]).map((canal)=>({id:canal.id,widthM:finite(canal.widthM,40),points:toM(canal.points)})).filter((canal)=>canal.points.length>=2);
  const urban=(Array.isArray(scenery?.urban)?scenery.urban:[]).map((area)=>({id:area.id,kind:area.kind||"city",points:toM(area.points)})).filter((area)=>area.points.length>=3);
  const treeBelts=(Array.isArray(scenery?.treeBelts)?scenery.treeBelts:[]).map((belt)=>({id:belt.id,widthM:finite(belt.widthM,20),points:toM(belt.points)})).filter((belt)=>belt.points.length>=2);
  const segDist=(x,y,a,b)=>{
    const dx=b[0]-a[0],dy=b[1]-a[1],l2=dx*dx+dy*dy||1;
    const t=clamp(((x-a[0])*dx+(y-a[1])*dy)/l2,0,1);
    return Math.hypot(x-(a[0]+dx*t),y-(a[1]+dy*t));
  };
  const nearLine=(x,y,points,radius)=>{
    for(let i=0;i<points.length-1;i+=1)if(segDist(x,y,points[i],points[i+1])<radius)return true;
    return false;
  };
  const onRoadOrCanal=(x,y)=>roads.some((road)=>nearLine(x,y,road.points,road.widthM/2+4))||canals.some((canal)=>nearLine(x,y,canal.points,canal.widthM/2+6));
  const inUrbanKind=(x,y,kinds)=>urban.some((area)=>kinds.includes(area.kind)&&inPolygon(x,y,area.points));
  const trees=[];
  const area=(worldBounds.maxX-worldBounds.minX)*(worldBounds.maxY-worldBounds.minY);
  const woods=Array.isArray(scenery?.woods)?scenery.woods:[];
  const tryTree=(x,y,r)=>{
    const d=distToTrack(x,y);
    if(d<halfWidth+24)return;
    if(distToPit(x,y)<26||isBlocked(x,y)||inGravel(x,y)||inWater(x,y,2))return;
    if(x<worldBounds.minX||x>worldBounds.maxX||y<worldBounds.minY||y>worldBounds.maxY)return;
    if(onRoadOrCanal(x,y)||inUrbanKind(x,y,["city","suburb"]))return;
    trees.push({x,y,r,tone:rnd()});
  };
  for(const sample of woods){
    const [ux,uy,density]=[Number(sample?.[0]),Number(sample?.[1]),Number(sample?.[2])||.5];
    if(!Number.isFinite(ux)||!Number.isFinite(uy))continue;
    const cx=ux*scale,cy=uy*scale;
    // Each sample covers roughly a 5-image-pixel cell (~15-20 m); fill it.
    const count=Math.round(1+density*3);
    for(let k=0;k<count;k+=1){
      tryTree(cx+(rnd()-.5)*18,cy+(rnd()-.5)*18,3.4+rnd()*3.8);
    }
  }
  for(const belt of treeBelts){
    for(let i=0;i<belt.points.length-1;i+=1){
      const a=belt.points[i],b=belt.points[i+1];
      const length=Math.hypot(b[0]-a[0],b[1]-a[1]);
      const count=Math.round(length*belt.widthM/70);
      for(let k=0;k<count;k+=1){
        const t=rnd(),off=(rnd()-.5)*belt.widthM;
        const nx=-(b[1]-a[1])/(length||1),ny=(b[0]-a[0])/(length||1);
        tryTree(a[0]+(b[0]-a[0])*t+nx*off,a[1]+(b[1]-a[1])*t+ny*off,3.2+rnd()*3.4);
      }
    }
  }
  for(const area of urban.filter((item)=>item.kind==="park")){
    const ab=boundsOf(area.points);
    const count=Math.round((ab.maxX-ab.minX)*(ab.maxY-ab.minY)/900);
    for(let k=0;k<count;k+=1){
      const x=ab.minX+rnd()*(ab.maxX-ab.minX),y=ab.minY+rnd()*(ab.maxY-ab.minY);
      if(inPolygon(x,y,area.points)&&rnd()<.55)tryTree(x,y,3.4+rnd()*3.8);
    }
  }
  const clusterCount=woods.length?Math.round(area/160000):Math.round(area/42000);
  for(let cluster=0;cluster<clusterCount;cluster+=1){
    const cx=worldBounds.minX+rnd()*(worldBounds.maxX-worldBounds.minX);
    const cy=worldBounds.minY+rnd()*(worldBounds.maxY-worldBounds.minY);
    const size=4+Math.floor(rnd()*14);
    const spread=12+rnd()*30;
    for(let k=0;k<size;k+=1){
      const angle=rnd()*TAU,dist=Math.sqrt(rnd())*spread;
      const x=cx+Math.cos(angle)*dist,y=cy+Math.sin(angle)*dist;
      tryTree(x,y,3.2+rnd()*3.6);
    }
  }

  // Dirt / worn patches far from the track for ground variety.
  const patches=[];
  for(let k=0;k<Math.round(area/220000);k+=1){
    const x=worldBounds.minX+rnd()*(worldBounds.maxX-worldBounds.minX);
    const y=worldBounds.minY+rnd()*(worldBounds.maxY-worldBounds.minY);
    if(distToTrack(x,y)<halfWidth+40||isBlocked(x,y)||inWater(x,y,30)||onRoadOrCanal(x,y)||inUrbanKind(x,y,["city","suburb"]))continue;
    patches.push({x,y,rx:20+rnd()*45,ry:12+rnd()*30,rot:rnd()*Math.PI});
  }

  return {
    id:pkg?.package_id||pkg?.track_id||"track",
    name:pkg?.name||"",
    lapLengthM,
    unitsToMetres:scale,
    spacingM:spacing,
    trackWidthM,
    halfWidthM:halfWidth,
    samples,
    centre,
    corners,
    kerbs,
    gravel,
    barriers,
    pit,
    pitSide,
    features,
    grid,
    stands,
    water,
    roads,
    canals,
    urban,
    palette:scenery?.palette||null,
    trees,
    patches,
    startFinishIndex:sfIndex,
    sectorBoundaries:(Array.isArray(intelligence.sector_boundaries)?intelligence.sector_boundaries:[]).map((p)=>Math.round(clamp(finite(p,0),0,1)*n)%n),
    bounds:worldBounds,
    trackBounds:{minX:box.minX-60,minY:box.minY-60,maxX:box.maxX+60,maxY:box.maxY+60},
    raceDirectionSign,
  };
}

/** Pose on the centreline at a lap progress (0..1) plus lateral offset in metres. */
export function worldPoseAtProgress(world,progress,lateralM=0){
  const n=world.samples.length;
  const position=((finite(progress,0)%1)+1)%1*n;
  const index=Math.floor(position)%n;
  const t=position-Math.floor(position);
  const a=world.samples[index],b=world.samples[(index+1)%n];
  const x=a.x+(b.x-a.x)*t,y=a.y+(b.y-a.y)*t;
  const nx=a.nx+(b.nx-a.nx)*t,ny=a.ny+(b.ny-a.ny)*t;
  let dh=b.heading-a.heading;
  while(dh>Math.PI)dh-=TAU;
  while(dh<-Math.PI)dh+=TAU;
  return {x:x+nx*lateralM,y:y+ny*lateralM,heading:a.heading+dh*t};
}

/** Pose along the (extended) pit lane at arc length `s` metres. */
export function pitPoseAtS(world,s){
  const pit=world?.pit;
  const lane=pit?.lane||[];
  const cumulative=pit?.cumulative||[];
  if(lane.length<2)return null;
  const target=clamp(finite(s,0),0,cumulative.at(-1)||0);
  let lo=0,hi=cumulative.length-1;
  while(hi-lo>1){const mid=(lo+hi)>>1;if(cumulative[mid]<=target)lo=mid;else hi=mid;}
  const a=lane[lo],b=lane[hi];
  const segment=(cumulative[hi]-cumulative[lo])||1;
  const t=(target-cumulative[lo])/segment;
  return {x:a[0]+(b[0]-a[0])*t,y:a[1]+(b[1]-a[1])*t,heading:Math.atan2(b[1]-a[1],b[0]-a[0])};
}
