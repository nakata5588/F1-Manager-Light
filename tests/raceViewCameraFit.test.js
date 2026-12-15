import test from "node:test";
import assert from "node:assert/strict";
import { bestFitRotation, fitView, screenToWorld, worldToScreen } from "../src/raceview/cameraFit.js";

// A tall, narrow circuit outline (400 m × 2000 m).
const tall=[];
for(let i=0;i<=100;i+=1){tall.push([0,i*20]);tall.push([400,i*20]);}

test("fit turns a tall circuit so it fills a wide screen without stretching it",()=>{
  const view=fitView(tall,1600,900);
  assert.notEqual(view.rot,0);
  const screen=tall.map(([x,y])=>worldToScreen(view,1600,900,x,y));
  const xs=screen.map((p)=>p[0]),ys=screen.map((p)=>p[1]);
  const usedW=Math.max(...xs)-Math.min(...xs),usedH=Math.max(...ys)-Math.min(...ys);
  // Upright it could use at most ~40% of the width; turned it uses most of it.
  assert.ok(usedW>1600*.8,`width used ${usedW}`);
  assert.ok(usedH<=900&&Math.min(...ys)>=0&&Math.min(...xs)>=0&&Math.max(...xs)<=1600);
  // Rigid: distances are scaled uniformly.
  const d=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const ratio1=d(screen[0],screen[1])/400,ratio2=d(screen[0],screen[200])/2000;
  assert.ok(Math.abs(ratio1-ratio2)<1e-9);
});

test("fit keeps the authored orientation when it already suits the screen",()=>{
  const wide=[[0,0],[2000,0],[2000,400],[0,400]];
  assert.equal(bestFitRotation(wide,1600,900).rot,0);
});

test("screen and world conversions are inverse for a turned camera",()=>{
  const view={cx:120,cy:-40,ppm:.8,rot:.7};
  const [x,y]=screenToWorld(view,1200,700,...worldToScreen(view,1200,700,333,-91));
  assert.ok(Math.abs(x-333)<1e-9&&Math.abs(y+91)<1e-9);
});

test("fit centres the circuit in the space left free by HUD panels",()=>{
  const view=fitView(tall,1600,900,{left:300});
  const xs=tall.map(([x,y])=>worldToScreen(view,1600,900,x,y)[0]);
  assert.ok(Math.min(...xs)>=300);
});
