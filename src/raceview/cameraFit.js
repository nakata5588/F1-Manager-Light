// Camera framing helpers for the race view.
//
// The circuit layout is never stretched: the world keeps its real shape and a
// single uniform scale. To make a tall, narrow circuit fill a wide screen in
// "fit" the camera may instead turn the whole picture (a rigid rotation),
// exactly like a TV broadcast map that is drawn at whatever angle suits the
// frame best.
//
// Conventions: screen = centre + R(rot) * (world - camera) * ppm, where R is a
// counter-clockwise rotation in canvas coordinates (y down), i.e. the same
// rotation ctx.rotate(rot) applies.

const STEP_DEG=5;
const MARGIN_M=60;
// Turning the picture must earn its keep: unless a turned view is clearly
// bigger, the track stays as authored.
const ROTATION_GAIN=1.08;

/** Every n-th centre-line point: enough to measure the track's extents. */
export function fitOutline(world,step=6){
  const samples=Array.isArray(world?.samples)?world.samples:[];
  const points=[];
  for(let index=0;index<samples.length;index+=step){
    const sample=samples[index];
    if(Number.isFinite(sample?.x)&&Number.isFinite(sample?.y))points.push([sample.x,sample.y]);
  }
  return points;
}

/** Track extents (plus margin) seen from a camera turned by `rot`. */
export function rotatedExtents(points,rot,margin=MARGIN_M){
  const c=Math.cos(rot),s=Math.sin(rot);
  let minU=Infinity,minV=Infinity,maxU=-Infinity,maxV=-Infinity;
  for(const [x,y] of points){
    const u=c*x-s*y,v=s*x+c*y;
    if(u<minU)minU=u;if(u>maxU)maxU=u;
    if(v<minV)minV=v;if(v>maxV)maxV=v;
  }
  return {minU:minU-margin,maxU:maxU+margin,minV:minV-margin,maxV:maxV+margin};
}

/**
 * The rotation (radians) that lets the track appear largest inside an
 * aw × ah screen area, with the resulting scale. Angles between -90° and +90°
 * are tried (5° steps); near-ties go to the smaller turn so the authored orientation wins
 * whenever it is about as good.
 */
export function bestFitRotation(points,aw,ah,{margin=MARGIN_M,gain=ROTATION_GAIN}={}){
  if(!points.length||!(aw>0)||!(ah>0))return {rot:0,ppm:1};
  const scaleAt=(rot)=>{
    const e=rotatedExtents(points,rot,margin);
    return Math.min(aw/Math.max(1,e.maxU-e.minU),ah/Math.max(1,e.maxV-e.minV));
  };
  const base=scaleAt(0);
  const tried=[];
  for(let deg=-90;deg<90;deg+=STEP_DEG){
    const rot=deg*Math.PI/180;
    tried.push({rot,ppm:deg===0?base:scaleAt(rot)});
  }
  const top=Math.max(...tried.map((item)=>item.ppm));
  // Smallest turn that is within 2% of the best framing.
  const best=tried.filter((item)=>item.ppm>=top*.98).sort((a,b)=>Math.abs(a.rot)-Math.abs(b.rot))[0];
  if(best.rot!==0&&best.ppm<base*gain)return {rot:0,ppm:base};
  return best;
}

/** World point → screen point for view {cx, cy, ppm, rot} on a W × H canvas. */
export function worldToScreen(view,W,H,x,y){
  const rot=Number(view?.rot)||0;
  const c=Math.cos(rot),s=Math.sin(rot);
  const dx=x-view.cx,dy=y-view.cy;
  return [W/2+(c*dx-s*dy)*view.ppm,H/2+(s*dx+c*dy)*view.ppm];
}

/** Screen-space offset (px) → world-space offset (m) for a view. */
export function screenDeltaToWorld(view,dx,dy){
  const rot=Number(view?.rot)||0;
  const c=Math.cos(rot),s=Math.sin(rot);
  return [(c*dx+s*dy)/view.ppm,(-s*dx+c*dy)/view.ppm];
}

/** Screen point → world point for view {cx, cy, ppm, rot}. */
export function screenToWorld(view,W,H,sx,sy){
  const [dx,dy]=screenDeltaToWorld(view,sx-W/2,sy-H/2);
  return [view.cx+dx,view.cy+dy];
}

/**
 * Camera that frames the whole circuit in the part of a W × H canvas left
 * free by HUD insets, turned when that shows the track clearly larger.
 */
export function fitView(points,W,H,insets={}){
  const finite=(value)=>Number.isFinite(Number(value))?Number(value):0;
  const l=Math.min(W*.4,finite(insets.left)),r=Math.min(W*.4,finite(insets.right));
  const t=Math.min(H*.4,finite(insets.top)),b=Math.min(H*.4,finite(insets.bottom));
  const aw=Math.max(80,W-l-r),ah=Math.max(80,H-t-b);
  const {rot,ppm:raw}=bestFitRotation(points,aw,ah);
  const ppm=raw*.96;
  const e=rotatedExtents(points,rot);
  // Centre of the turned box, back in world coordinates.
  const mu=(e.minU+e.maxU)/2,mv=(e.minV+e.maxV)/2;
  const c=Math.cos(rot),s=Math.sin(rot);
  const wx=c*mu+s*mv,wy=-s*mu+c*mv;
  // Put that centre on the middle of the free area, not the canvas.
  const [ox,oy]=screenDeltaToWorld({ppm,rot},l+aw/2-W/2,t+ah/2-H/2);
  return {cx:wx-ox,cy:wy-oy,ppm,rot};
}
