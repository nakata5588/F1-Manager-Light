// src/raceview/carSprites.js
// Top-down car sprites, painted once per livery into an offscreen bitmap and
// then blitted (scaled/rotated) every frame. The nose points along +x.

import { raceCarNominalLengthM, raceCarNominalWidthM } from "../domain/raceCarPresentation.js";

const SPRITE_PX_PER_M=40;
const cache=new Map();

function makeCanvas(width,height){
  if(typeof OffscreenCanvas!=="undefined")return new OffscreenCanvas(width,height);
  const canvas=document.createElement("canvas");
  canvas.width=width;canvas.height=height;
  return canvas;
}

function roundRect(ctx,x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.quadraticCurveTo(x+w,y,x+w,y+r);
  ctx.lineTo(x+w,y+h-r);ctx.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  ctx.lineTo(x+r,y+h);ctx.quadraticCurveTo(x,y+h,x,y+h-r);
  ctx.lineTo(x,y+r);ctx.quadraticCurveTo(x,y,x+r,y);ctx.closePath();
}

/**
 * Returns {canvas, lengthM, widthM, pxPerM}. The sprite is centred on the
 * car; drawing it at (−lengthM/2, −widthM/2) in a metre-space transform puts
 * the car's centre at the origin.
 */
export function carSprite({year=1980,primary="#94a3b8",secondary="#e2e8f0",accent="#111827",number=null,retired=false}={}){
  const key=`${year}|${primary}|${secondary}|${accent}|${number??""}|${retired?1:0}`;
  if(cache.has(key))return cache.get(key);
  const L=raceCarNominalLengthM(year),W=raceCarNominalWidthM(year);
  const pad=.35;
  const px=SPRITE_PX_PER_M;
  const canvas=makeCanvas(Math.ceil((L+pad*2)*px),Math.ceil((W+pad*2)*px));
  const ctx=canvas.getContext("2d");
  ctx.scale(px,px);
  ctx.translate(pad+L/2,pad+W/2);
  const body=retired?"#6b7280":primary;
  const half=W/2;
  // Proportions expressed as fractions of length (x from −L/2 rear to +L/2 nose).
  const X=(f)=>-L/2+f*L;

  // Soft shadow.
  ctx.fillStyle="rgba(0,0,0,.32)";
  roundRect(ctx,X(.02)+.12,-half*.92+.12,L*.96,W*.92,.25);ctx.fill();

  // Tyres.
  ctx.fillStyle="#141414";
  const rearLen=L*.15,rearW=W*.24,frontLen=L*.12,frontW=W*.17;
  roundRect(ctx,X(.08),-half,rearLen,rearW,.08);ctx.fill();
  roundRect(ctx,X(.08),half-rearW,rearLen,rearW,.08);ctx.fill();
  roundRect(ctx,X(.72),-half*.93,frontLen,frontW,.07);ctx.fill();
  roundRect(ctx,X(.72),half*.93-frontW,frontLen,frontW,.07);ctx.fill();
  ctx.fillStyle="rgba(255,255,255,.12)";
  ctx.fillRect(X(.08),-half+.04,rearLen,.05);ctx.fillRect(X(.08),half-rearW+.04,rearLen,.05);

  // Rear wing (secondary) with end plates.
  ctx.fillStyle=secondary;
  ctx.fillRect(X(0),-half*.62,L*.07,W*.62*2);
  ctx.fillStyle="#1f2937";
  ctx.fillRect(X(0),-half*.66,L*.07,.06);ctx.fillRect(X(0),half*.66-.06,L*.07,.06);

  // Ground-effect sidepods.
  ctx.fillStyle=body;
  ctx.beginPath();
  ctx.moveTo(X(.2),-half*.64);ctx.lineTo(X(.58),-half*.66);ctx.lineTo(X(.64),-half*.42);
  ctx.lineTo(X(.64),half*.42);ctx.lineTo(X(.58),half*.66);ctx.lineTo(X(.2),half*.64);ctx.closePath();
  ctx.fill();
  // Livery band along the sidepods.
  ctx.fillStyle=secondary;
  ctx.fillRect(X(.26),-half*.62,L*.32,W*.1);
  ctx.fillRect(X(.26),half*.62-W*.1,L*.32,W*.1);

  // Monocoque + nose.
  ctx.fillStyle=body;
  ctx.beginPath();
  ctx.moveTo(X(.14),-half*.3);ctx.lineTo(X(.6),-half*.28);ctx.lineTo(X(.93),-half*.12);
  ctx.lineTo(X(.98),0);ctx.lineTo(X(.93),half*.12);ctx.lineTo(X(.6),half*.28);ctx.lineTo(X(.14),half*.3);ctx.closePath();
  ctx.fill();
  // Engine cover stripe.
  ctx.fillStyle=secondary;
  ctx.beginPath();
  ctx.moveTo(X(.14),-half*.1);ctx.lineTo(X(.5),-half*.09);ctx.lineTo(X(.5),half*.09);ctx.lineTo(X(.14),half*.1);ctx.closePath();
  ctx.fill();

  // Front wing.
  ctx.fillStyle=secondary;
  ctx.beginPath();
  ctx.moveTo(X(.87),-half*.78);ctx.lineTo(X(.95),-half*.7);ctx.lineTo(X(.95),half*.7);ctx.lineTo(X(.87),half*.78);ctx.closePath();
  ctx.fill();

  // Cockpit + helmet.
  ctx.fillStyle="#0b0d10";
  roundRect(ctx,X(.5),-half*.18,L*.13,W*.36,.1);ctx.fill();
  ctx.fillStyle=accent;
  ctx.beginPath();ctx.arc(X(.545),0,W*.12,0,Math.PI*2);ctx.fill();
  ctx.fillStyle="rgba(255,255,255,.35)";
  ctx.beginPath();ctx.arc(X(.535),-W*.04,W*.05,0,Math.PI*2);ctx.fill();

  // Race number on the nose.
  if(number!=null&&number!==""){
    ctx.save();
    ctx.translate(X(.8),0);ctx.rotate(Math.PI/2);
    ctx.fillStyle="#ffffff";
    ctx.beginPath();ctx.arc(0,0,W*.13,0,Math.PI*2);ctx.fill();
    ctx.fillStyle="#111";
    ctx.font=`900 ${W*.17}px system-ui, sans-serif`;
    ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.fillText(String(number).slice(0,2),0,W*.01);
    ctx.restore();
  }

  const sprite={canvas,lengthM:L+pad*2,widthM:W+pad*2,carLengthM:L,carWidthM:W,pxPerM:px};
  cache.set(key,sprite);
  return sprite;
}
