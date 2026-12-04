import test from "node:test";
import assert from "node:assert/strict";
import { createCarMotion } from "../src/raceview/carMotion.js";

// Game-like loop: ~60 Hz frames, 100 ms engine ticks, store commits coalesced
// to >= 80 ms. A car at constant speed should advance evenly on screen.
function simulate({speed=1,seconds=12,events=[]}={}){
  const realNow={value:0};
  const originalNow=performance.now.bind(performance);
  performance.now=()=>realNow.value;
  try{
    const motion=createCarMotion();
    const v=60;
    const state={speed,running:true,simMs:0};
    let real=0,acc=0,pending=0,lastCommit=-1e9,prev=null;
    const perFrame=[];let freezes=0,backwards=0;
    while(real<seconds*1000){
      const dt=16.67;
      real+=dt;realNow.value=real;
      for(const [at,fn] of events)if(real-dt<at&&real>=at)fn(state);
      if(state.running)pending+=dt*state.speed;
      if(real-lastCommit>=80){
        lastCommit=real;acc+=pending;pending=0;
        while(acc>=100){acc-=100;state.simMs+=100;}
        motion.update([{car_id:"c1",absolute_distance_m:v*state.simMs/1000,lateral_offset_m:0}],{
          playbackRunning:state.running,playbackSpeed:state.speed,simTimeMs:state.simMs,
        });
      }
      const shown=motion.sample(real).get("c1").absoluteDistanceM;
      if(prev!=null&&real>2000){
        const d=shown-prev;
        if(state.running)perFrame.push(d/(v*state.speed*dt/1000));
        if(state.running&&d<=1e-6)freezes+=1;
        if(d<-0.01)backwards+=1;
      }
      prev=shown;
    }
    const mean=perFrame.reduce((a,b)=>a+b,0)/perFrame.length;
    const sd=Math.sqrt(perFrame.reduce((a,b)=>a+(b-mean)**2,0)/perFrame.length);
    return {variation:sd/mean,freezes,backwards,lagM:v*state.simMs/1000-prev};
  }finally{
    performance.now=originalNow;
  }
}

test("cars advance evenly between engine updates at every playback speed",()=>{
  for(const speed of [1,4,16]){
    const result=simulate({speed});
    assert.equal(result.freezes,0,`no frozen frames at x${speed}`);
    assert.equal(result.backwards,0,`never moves backwards at x${speed}`);
    assert.ok(result.variation<0.05,`speed on screen varies ${(result.variation*100).toFixed(1)}% at x${speed}`);
  }
});

test("render delay stays small and recovers after pause, speed change and fast-forward",()=>{
  const result=simulate({seconds:16,events:[
    [3000,(s)=>{s.speed=16;}],
    [6000,(s)=>{s.running=false;}],
    [7000,(s)=>{s.running=true;}],
    [9000,(s)=>{s.simMs+=60000;}],
    [12000,(s)=>{s.speed=1;}],
  ]});
  // At x1 the view runs about 0.1 s behind the engine.
  assert.ok(result.lagM>=0&&result.lagM<15,`lag ${result.lagM.toFixed(1)} m`);
});

test("a restarted race starts over instead of interpolating backwards",()=>{
  const originalNow=performance.now.bind(performance);
  let now=0;performance.now=()=>now;
  try{
    const motion=createCarMotion();
    for(let k=0;k<20;k+=1){
      now+=100;
      motion.update([{car_id:"c1",absolute_distance_m:k*6}],{playbackRunning:true,playbackSpeed:1,simTimeMs:k*100});
      motion.sample(now);
    }
    now+=100;
    motion.update([{car_id:"c1",absolute_distance_m:0}],{playbackRunning:true,playbackSpeed:1,simTimeMs:0});
    assert.equal(motion.sample(now).get("c1").absoluteDistanceM,0);
  }finally{
    performance.now=originalNow;
  }
});

test("a sudden sideways move in one engine step eases on screen",()=>{
  const originalNow=performance.now.bind(performance);
  let now=0;performance.now=()=>now;
  try{
    const motion=createCarMotion();
    const shown=[];
    let simMs=0;
    for(let frame=0;frame<120;frame+=1){
      now+=16.67;
      if(frame%5===0){
        simMs+=100;
        // The engine moves the car 2 m sideways in a single step at 0.5 s.
        const lateral=simMs>=500?2:0;
        motion.update([{car_id:"c1",absolute_distance_m:simMs*0.06,lateral_offset_m:lateral}],{playbackRunning:true,playbackSpeed:1,simTimeMs:simMs});
      }
      shown.push(motion.sample(now).get("c1").lateralOffsetM);
    }
    const steps=shown.slice(1).map((value,index)=>Math.abs(value-shown[index]));
    // Never more than ~0.12 m per 60 Hz frame (about 6 m/s), and it gets there.
    assert.ok(Math.max(...steps)<=0.11,`largest step ${Math.max(...steps).toFixed(3)} m`);
    assert.ok(Math.abs(shown.at(-1)-2)<0.01,`settles at 2 m (${shown.at(-1).toFixed(3)})`);
  }finally{
    performance.now=originalNow;
  }
});
