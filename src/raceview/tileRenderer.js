// src/raceview/tileRenderer.js
// Caches the static track world as bitmap tiles so the race view only has to
// blit images and draw the cars every frame.
//
// Zoom is quantised to power-of-two levels. Each level renders lazily in
// fixed-size tiles. A single low-resolution overview bitmap covers the whole
// world and is used as a fallback while tiles for the current level are still
// being painted.
//
// Where the browser supports it, tiles are painted by background workers
// (OffscreenCanvas) and come back as ImageBitmaps, so painting never costs the
// UI thread a frame; the road ahead of a followed car is requested in advance.
// Otherwise tiles are painted on the UI thread within a small time budget.
//
// Tiles are drawn at fractional screen positions so the track scrolls as
// smoothly as the cars move (whole-pixel snapping made the background advance
// unevenly under a following camera). Each tile carries a small painted bleed
// margin, so neighbours overlap with identical pixels and no seams show.

import { paintTrackWorld, raceViewTextures } from "./trackPainter.js";

const TILE_PX=384;
const BLEED_PX=2;
const MAX_TILES=220;
const OVERVIEW_MAX_PX=2600;
// The grass beyond the painted scenery is baked once per world into one
// bitmap of at most this size, covering the scenery plus this share of its
// size on every side (a turned or zoomed-out camera can see past it).
const BACKDROP_MAX_PX=2560;
const BACKDROP_MARGIN=0.75;
const BACKDROP_FILL="#6f9a3c";
// UI-thread fallback: at most this many new tiles / this long per frame.
const NEW_TILES_PER_FRAME=3;
const NEW_TILE_BUDGET_MS=6;
// Worker mode: tiles in flight per worker (small, so priorities stay fresh).
const IN_FLIGHT_PER_WORKER=2;

function makeCanvas(width,height){
  if(typeof OffscreenCanvas!=="undefined")return new OffscreenCanvas(width,height);
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  return canvas;
}

function workersSupported(){
  return typeof Worker!=="undefined"&&
    typeof OffscreenCanvas!=="undefined"&&
    typeof OffscreenCanvas.prototype?.transferToImageBitmap==="function";
}

// Plain grass for the part of a view that reaches past the painted scenery.
// Same texture, layers and world anchoring as the painter's ground, drawn in
// the caller's current transform, so it continues the ground without a band.
function paintGroundBackdrop(ctx,world,view,ppm){
  const grass=raceViewTextures(world?.palette)?.grass;
  if(!grass)return;
  const layer=(metresPerTile,rotateDeg,alpha)=>{
    const pattern=ctx.createPattern(grass,"repeat");
    const s=metresPerTile/grass.width;
    if(pattern&&typeof DOMMatrix!=="undefined")pattern.setTransform(new DOMMatrix().rotate(rotateDeg).scale(s,s));
    ctx.globalAlpha=alpha;
    ctx.fillStyle=pattern||"#6f9a3c";
    ctx.fillRect(view.x,view.y,view.w,view.h);
  };
  ctx.save();
  ctx.scale(ppm,ppm);
  ctx.translate(-view.x,-view.y);
  layer(173,0,1);
  layer(461,37,.45);
  layer(61,71,.25);
  ctx.restore();
}

function releaseTile(tile){
  if(tile&&typeof tile.close==="function"){
    try{tile.close();}catch{/* already released */}
  }
}

export class TrackTileRenderer{
  constructor(world,{minTrackPx=4,useWorkers=true}={}){
    this.world=world;
    this.minTrackPx=minTrackPx;
    this.tiles=new Map();
    this.overview=null;
    this.overviewPpm=0;
    this.backdrop=null;
    this.workers=[];
    this.inFlight=new Map(); // key -> worker index
    this.wanted=[];          // [key, level, tx, ty] in priority order, this frame
    this.wantedKeys=new Set();
    this.disposed=false;
    this.avgTileMs=8;
    if(useWorkers)this.startWorkers();
  }

  startWorkers(){
    if(!workersSupported())return;
    const cores=typeof navigator!=="undefined"?Number(navigator.hardwareConcurrency)||2:2;
    const count=cores>=4?2:1;
    try{
      for(let index=0;index<count;index+=1){
        const worker=new Worker(new URL("./tileWorker.js",import.meta.url),{type:"module"});
        worker.onmessage=(event)=>this.onWorkerMessage(event.data);
        worker.onerror=()=>this.stopWorkers();
        worker.postMessage({type:"world",world:this.world,minTrackPx:this.minTrackPx});
        this.workers.push(worker);
      }
    }catch{
      this.stopWorkers();
    }
  }

  stopWorkers(){
    for(const worker of this.workers){
      try{worker.terminate();}catch{/* ignore */}
    }
    this.workers=[];
    this.inFlight.clear();
  }

  onWorkerMessage(message){
    const key=message?.key;
    if(key)this.inFlight.delete(key);
    if(this.disposed){releaseTile(message?.bitmap);return;}
    if(message?.type==="error"){
      // A worker that cannot paint falls back to the UI-thread path.
      this.stopWorkers();
      return;
    }
    if(message?.type==="tile"&&message.bitmap){
      if(this.tiles.has(key))releaseTile(this.tiles.get(key));
      this.tiles.set(key,message.bitmap);
      this.evict();
    }
    this.pump();
  }

  dispose(){
    this.disposed=true;
    this.stopWorkers();
    for(const tile of this.tiles.values())releaseTile(tile);
    this.tiles.clear();
    this.overview=null;
    this.backdrop=null;
  }

  evict(){
    while(this.tiles.size>MAX_TILES){
      const oldest=this.tiles.keys().next().value;
      releaseTile(this.tiles.get(oldest));
      this.tiles.delete(oldest);
    }
  }

  // Lazily build the whole-world fallback bitmap.
  ensureOverview(){
    if(this.overview)return;
    const b=this.world.bounds;
    const w=b.maxX-b.minX,h=b.maxY-b.minY;
    const ppm=Math.min(OVERVIEW_MAX_PX/w,OVERVIEW_MAX_PX/h);
    const canvas=makeCanvas(Math.ceil(w*ppm),Math.ceil(h*ppm));
    paintTrackWorld(canvas.getContext("2d"),this.world,{x:b.minX,y:b.minY,w,h},ppm,{minTrackPx:this.minTrackPx,drawGrid:false});
    this.overview=canvas;
    this.overviewPpm=ppm;
  }

  // Lazily bake the grass that continues the ground past the painted scenery.
  // Painting it every frame (three full-screen pattern fills) made the turned
  // FIT view several times slower to draw; one bitmap is drawn as one blit.
  ensureBackdrop(){
    if(this.backdrop)return;
    const b=this.world.bounds;
    const w=b.maxX-b.minX,h=b.maxY-b.minY;
    const margin=Math.max(w,h)*BACKDROP_MARGIN;
    const area={x:b.minX-margin,y:b.minY-margin,w:w+2*margin,h:h+2*margin};
    const ppm=Math.min(this.overviewPpm||Infinity,BACKDROP_MAX_PX/area.w,BACKDROP_MAX_PX/area.h);
    const canvas=makeCanvas(Math.max(1,Math.ceil(area.w*ppm)),Math.max(1,Math.ceil(area.h*ppm)));
    const ctx=canvas.getContext("2d");
    ctx.fillStyle=BACKDROP_FILL;
    ctx.fillRect(0,0,canvas.width,canvas.height);
    paintGroundBackdrop(ctx,this.world,area,ppm);
    this.backdrop={canvas,ppm,area};
  }

  // Grass for the parts of a view {x0, y0, viewW, viewH} (metres) outside the
  // painted scenery, from the baked bitmap. Only the strips outside the
  // scenery are drawn; the scenery itself is drawn over the rest.
  drawBackdrop(ctx,x0,y0,viewW,viewH,ppm){
    this.ensureBackdrop();
    const {canvas,ppm:bp,area}=this.backdrop;
    const b=this.world.bounds;
    const x1=x0+viewW,y1=y0+viewH;
    const strips=[];
    if(y0<b.minY)strips.push([x0,y0,x1,Math.min(y1,b.minY)]);
    if(y1>b.maxY)strips.push([x0,Math.max(y0,b.maxY),x1,y1]);
    const my0=Math.max(y0,b.minY),my1=Math.min(y1,b.maxY);
    if(my1>my0){
      if(x0<b.minX)strips.push([x0,my0,Math.min(x1,b.minX),my1]);
      if(x1>b.maxX)strips.push([Math.max(x0,b.maxX),my0,x1,my1]);
    }
    for(const [ax,ay,bx,by] of strips){
      if(!(bx>ax&&by>ay))continue;
      // Beyond even the baked area: the grass's base colour.
      if(ax<area.x||ay<area.y||bx>area.x+area.w||by>area.y+area.h){
        ctx.fillStyle=BACKDROP_FILL;
        ctx.fillRect((ax-x0)*ppm,(ay-y0)*ppm,(bx-ax)*ppm,(by-ay)*ppm);
      }
      const cx0=Math.max(ax,area.x),cy0=Math.max(ay,area.y);
      const cx1=Math.min(bx,area.x+area.w),cy1=Math.min(by,area.y+area.h);
      if(!(cx1>cx0&&cy1>cy0))continue;
      ctx.drawImage(
        canvas,
        (cx0-area.x)*bp,(cy0-area.y)*bp,(cx1-cx0)*bp,(cy1-cy0)*bp,
        (cx0-x0)*ppm,(cy0-y0)*ppm,(cx1-cx0)*ppm,(cy1-cy0)*ppm
      );
    }
  }

  static levelFor(ppm){
    // Levels: ..., 0.5, 1, 2, 4, 8, 16 px per metre. Round up so tiles are
    // never upscaled by more than 2x.
    return Math.pow(2,Math.ceil(Math.log2(Math.max(.05,ppm))));
  }

  cached(key){
    const tile=this.tiles.get(key);
    if(tile){
      // Refresh LRU order.
      this.tiles.delete(key);
      this.tiles.set(key,tile);
    }
    return tile||null;
  }

  paintNow(level,tx,ty){
    const key=`${level}:${tx}:${ty}`;
    const started=performance.now();
    const size=TILE_PX/level;
    const bleed=BLEED_PX/level;
    const canvas=makeCanvas(TILE_PX+2*BLEED_PX,TILE_PX+2*BLEED_PX);
    paintTrackWorld(
      canvas.getContext("2d"),
      this.world,
      {x:tx*size-bleed,y:ty*size-bleed,w:size+2*bleed,h:size+2*bleed},
      level,
      {minTrackPx:this.minTrackPx,drawGrid:false}
    );
    this.avgTileMs=this.avgTileMs*.8+(performance.now()-started)*.2;
    this.tiles.set(key,canvas);
    this.evict();
    return canvas;
  }

  want(level,tx,ty){
    const key=`${level}:${tx}:${ty}`;
    if(this.tiles.has(key)||this.wantedKeys.has(key))return;
    this.wantedKeys.add(key);
    this.wanted.push([key,level,tx,ty]);
  }

  // Hand the highest-priority wanted tiles to idle workers.
  pump(){
    if(!this.workers.length)return;
    const capacity=this.workers.length*IN_FLIGHT_PER_WORKER;
    for(const [key,level,tx,ty] of this.wanted){
      if(this.inFlight.size>=capacity)break;
      if(this.inFlight.has(key)||this.tiles.has(key))continue;
      const load=new Array(this.workers.length).fill(0);
      for(const index of this.inFlight.values())load[index]+=1;
      const index=load.indexOf(Math.min(...load));
      this.inFlight.set(key,index);
      this.workers[index].postMessage({type:"tile",key,level,tx,ty,tilePx:TILE_PX,bleedPx:BLEED_PX});
    }
  }

  /**
   * Draw the world for camera {cx, cy, ppm, rot} into a context of size W×H
   * (CSS px, already scaled for devicePixelRatio by the caller). `rot` turns
   * the whole picture about the screen centre (radians, as ctx.rotate).
   * Returns true when every tile was ready (no fallback used).
   */
  draw(ctx,{cx,cy,ppm,rot=0},W,H){
    if(!rot)return this.drawAxisAligned(ctx,{cx,cy,ppm},W,H);
    // A turned camera: paint the axis-aligned box that covers the turned
    // screen, then rotate it into place about the screen centre.
    const c=Math.abs(Math.cos(rot)),s=Math.abs(Math.sin(rot));
    const W2=W*c+H*s,H2=W*s+H*c;
    ctx.save();
    ctx.translate(W/2,H/2);
    ctx.rotate(rot);
    ctx.translate(-W2/2,-H2/2);
    const complete=this.drawAxisAligned(ctx,{cx,cy,ppm},W2,H2);
    ctx.restore();
    return complete;
  }

  drawAxisAligned(ctx,{cx,cy,ppm},W,H){
    this.ensureOverview();
    this.wanted=[];
    this.wantedKeys.clear();
    const viewW=W/ppm,viewH=H/ppm;
    const x0=cx-viewW/2,y0=cy-viewH/2;
    ctx.save();
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality="high";
    const b=this.world.bounds;
    if(x0<b.minX||y0<b.minY||x0+viewW>b.maxX||y0+viewH>b.maxY){
      // The view reaches past the painted scenery: carry on with plain grass
      // so the circuit never sits in an empty band.
      this.drawBackdrop(ctx,x0,y0,viewW,viewH,ppm);
    }
    const s=ppm/this.overviewPpm;
    // Only the visible part of the overview bitmap is drawn (source rect), so
    // the fallback costs one viewport-sized blit.
    const drawOverview=()=>{
      const op=this.overviewPpm;
      let sx=(x0-b.minX)*op,sy=(y0-b.minY)*op,sw=viewW*op,sh=viewH*op;
      let dx=0,dy=0,dw=W,dh=H;
      if(sx<0){dx-=sx*s;dw+=sx*s;sw+=sx;sx=0;}
      if(sy<0){dy-=sy*s;dh+=sy*s;sh+=sy;sy=0;}
      const ow=this.overview.width,oh=this.overview.height;
      if(sx+sw>ow){const cut=sx+sw-ow;sw-=cut;dw-=cut*s;}
      if(sy+sh>oh){const cut=sy+sh-oh;sh-=cut;dh-=cut*s;}
      if(sw>0&&sh>0&&dw>0&&dh>0)ctx.drawImage(this.overview,sx,sy,sw,sh,dx,dy,dw,dh);
    };
    if(ppm<=this.overviewPpm*1.25){drawOverview();ctx.restore();return true;}

    const level=TrackTileRenderer.levelFor(ppm);
    const size=TILE_PX/level;
    const scale=ppm/level;
    const useWorkers=this.workers.length>0;
    let budget=NEW_TILES_PER_FRAME;
    let complete=true;
    const tx0=Math.floor(x0/size),tx1=Math.floor((x0+viewW)/size);
    const ty0=Math.floor(y0/size),ty1=Math.floor((y0+viewH)/size);
    // Nearest the centre first.
    const order=[];
    for(let tx=tx0;tx<=tx1;tx+=1)for(let ty=ty0;ty<=ty1;ty+=1){
      const dx=(tx+.5)*size-cx,dy=(ty+.5)*size-cy;
      order.push([dx*dx+dy*dy,tx,ty]);
    }
    order.sort((p,q)=>p[0]-q[0]);
    // If any visible tile is still missing, lay the overview underneath once;
    // painted tiles are drawn over it.
    if(order.some(([,tx,ty])=>!this.tiles.has(`${level}:${tx}:${ty}`)))drawOverview();
    const started=performance.now();
    const tileSpan=TILE_PX*scale;
    const bleedSpan=BLEED_PX*scale;
    for(const [,tx,ty] of order){
      const key=`${level}:${tx}:${ty}`;
      let tile=this.cached(key);
      if(!tile){
        if(useWorkers){
          this.want(level,tx,ty);
        }else if(budget>0&&performance.now()-started<NEW_TILE_BUDGET_MS){
          tile=this.paintNow(level,tx,ty);
          budget-=1;
        }
      }
      const sx=(tx*size-x0)*ppm,sy=(ty*size-y0)*ppm;
      if(!tile){
        // The overview underneath shows through until the tile arrives.
        complete=false;
        continue;
      }
      ctx.drawImage(tile,sx-bleedSpan,sy-bleedSpan,tileSpan+2*bleedSpan,tileSpan+2*bleedSpan);
    }
    ctx.restore();
    if(useWorkers)this.pump();
    return complete;
  }

  /**
   * Prepares the tiles a camera of W×H at `ppm` would need around each world
   * point in `centres` (nearest first), e.g. the road ahead of a followed car.
   * With workers these are queued after the visible tiles; on the UI thread
   * they are painted only while `budgetMs` allows a whole tile.
   */
  warm(centres,{ppm,W,H,budgetMs=3}={}){
    if(!Array.isArray(centres)||!centres.length||!(ppm>this.overviewPpm*1.25))return 0;
    const useWorkers=this.workers.length>0;
    const started=performance.now();
    const level=TrackTileRenderer.levelFor(ppm);
    const size=TILE_PX/level;
    const halfW=W/ppm/2,halfH=H/ppm/2;
    let count=0;
    for(const centre of centres){
      const tx0=Math.floor((centre.x-halfW)/size),tx1=Math.floor((centre.x+halfW)/size);
      const ty0=Math.floor((centre.y-halfH)/size),ty1=Math.floor((centre.y+halfH)/size);
      for(let tx=tx0;tx<=tx1;tx+=1){
        for(let ty=ty0;ty<=ty1;ty+=1){
          if(this.tiles.has(`${level}:${tx}:${ty}`))continue;
          if(useWorkers){
            this.want(level,tx,ty);
            count+=1;
            continue;
          }
          // Only start a tile that is expected to fit in the remaining budget.
          if(performance.now()-started+this.avgTileMs>budgetMs)return count;
          this.paintNow(level,tx,ty);
          count+=1;
        }
      }
    }
    if(useWorkers)this.pump();
    return count;
  }
}
