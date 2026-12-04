// src/raceview/tileWorker.js
// Paints track tiles off the UI thread. The main thread sends the static track
// world once, then asks for tiles by (level, tx, ty); each tile comes back as
// a transferable ImageBitmap that the Race View only has to blit.

import { paintTrackWorld } from "./trackPainter.js";

let world=null;
let minTrackPx=4;

self.onmessage=(event)=>{
  const message=event.data||{};
  if(message.type==="world"){
    world=message.world;
    minTrackPx=Number(message.minTrackPx)||4;
    return;
  }
  if(message.type!=="tile"||!world)return;
  const {key,level,tx,ty,tilePx,bleedPx}=message;
  try{
    const size=tilePx/level;
    const bleed=bleedPx/level;
    const canvas=new OffscreenCanvas(tilePx+2*bleedPx,tilePx+2*bleedPx);
    paintTrackWorld(
      canvas.getContext("2d"),
      world,
      {x:tx*size-bleed,y:ty*size-bleed,w:size+2*bleed,h:size+2*bleed},
      level,
      {minTrackPx,drawGrid:false}
    );
    const bitmap=canvas.transferToImageBitmap();
    self.postMessage({type:"tile",key,bitmap},[bitmap]);
  }catch(error){
    self.postMessage({type:"error",key,message:String(error?.message||error)});
  }
};
