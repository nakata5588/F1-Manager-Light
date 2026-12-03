// src/raceview/tileRenderer.js
// Caches the static track world as bitmap tiles so the race view only has to
// blit images and draw the cars every frame.
//
// Zoom is quantised to power-of-two levels. Each level renders lazily in
// fixed-size tiles (a few new tiles per frame, so panning never stalls). A
// single low-resolution overview bitmap covers the whole world and is used as
// a fallback while tiles for the current level are still being painted.

import { paintTrackWorld } from "./trackPainter.js";

const TILE_PX=384;
const MAX_TILES=180;
const NEW_TILES_PER_FRAME=4;
const OVERVIEW_MAX_PX=2600;

function makeCanvas(width,height){
  if(typeof OffscreenCanvas!=="undefined")return new OffscreenCanvas(width,height);
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  return canvas;
}

export class TrackTileRenderer{
  constructor(world,{minTrackPx=4}={}){
    this.world=world;
    this.minTrackPx=minTrackPx;
    this.tiles=new Map();
    this.overview=null;
    this.overviewPpm=0;
  }

  dispose(){
    this.tiles.clear();
    this.overview=null;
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

  static levelFor(ppm){
    // Levels: ..., 0.5, 1, 2, 4, 8, 16 px per metre. Round up so tiles are
    // never upscaled by more than 2x.
    return Math.pow(2,Math.ceil(Math.log2(Math.max(.05,ppm))));
  }

  tile(level,tx,ty,allowNew){
    const key=`${level}:${tx}:${ty}`;
    const cached=this.tiles.get(key);
    if(cached){
      // Refresh LRU order.
      this.tiles.delete(key);
      this.tiles.set(key,cached);
      return cached;
    }
    if(!allowNew)return null;
    const size=TILE_PX/level;
    const canvas=makeCanvas(TILE_PX,TILE_PX);
    paintTrackWorld(canvas.getContext("2d"),this.world,{x:tx*size,y:ty*size,w:size,h:size},level,{minTrackPx:this.minTrackPx,drawGrid:false});
    this.tiles.set(key,canvas);
    while(this.tiles.size>MAX_TILES){
      const oldest=this.tiles.keys().next().value;
      this.tiles.delete(oldest);
    }
    return canvas;
  }

  /**
   * Draw the world for camera {cx, cy, ppm} into a context of size W×H (CSS
   * px, already scaled for devicePixelRatio by the caller).
   * Returns true when every tile was ready (no fallback used).
   */
  draw(ctx,{cx,cy,ppm},W,H){
    this.ensureOverview();
    const viewW=W/ppm,viewH=H/ppm;
    const x0=cx-viewW/2,y0=cy-viewH/2;
    ctx.save();
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality="high";
    ctx.fillStyle="#6f7a3f";
    ctx.fillRect(0,0,W,H);
    const b=this.world.bounds;
    const s=ppm/this.overviewPpm;
    const drawOverview=(clip=null)=>{
      ctx.save();
      if(clip){ctx.beginPath();ctx.rect(clip[0],clip[1],clip[2],clip[3]);ctx.clip();}
      ctx.drawImage(this.overview,(b.minX-x0)*ppm,(b.minY-y0)*ppm,this.overview.width*s,this.overview.height*s);
      ctx.restore();
    };
    if(ppm<=this.overviewPpm*1.25){drawOverview();ctx.restore();return true;}

    const level=TrackTileRenderer.levelFor(ppm);
    const size=TILE_PX/level;
    const scale=ppm/level;
    let budget=NEW_TILES_PER_FRAME;
    let complete=true;
    const tx0=Math.floor(x0/size),tx1=Math.floor((x0+viewW)/size);
    const ty0=Math.floor(y0/size),ty1=Math.floor((y0+viewH)/size);
    // Paint tiles nearest the centre first.
    const order=[];
    for(let tx=tx0;tx<=tx1;tx+=1)for(let ty=ty0;ty<=ty1;ty+=1){
      const dx=(tx+.5)*size-cx,dy=(ty+.5)*size-cy;
      order.push([dx*dx+dy*dy,tx,ty]);
    }
    order.sort((p,q)=>p[0]-q[0]);
    const started=performance.now();
    for(const [,tx,ty] of order){
      const existed=this.tiles.has(`${level}:${tx}:${ty}`);
      // Create new tiles only within a small per-frame time budget.
      const allowNew=budget>0&&performance.now()-started<8;
      const tile=this.tile(level,tx,ty,allowNew);
      const sx=Math.floor((tx*size-x0)*ppm),sy=Math.floor((ty*size-y0)*ppm);
      const sw=Math.ceil(TILE_PX*scale)+1;
      if(!tile){
        complete=false;
        // Only the missing area falls back to the low-resolution overview.
        drawOverview([sx,sy,sw,sw]);
        continue;
      }
      if(!existed)budget-=1;
      ctx.drawImage(tile,sx,sy,sw,sw);
    }
    ctx.restore();
    return complete;
  }
}
