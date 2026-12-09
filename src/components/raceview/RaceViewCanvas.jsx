// src/components/raceview/RaceViewCanvas.jsx
// Canvas race view: painted top-down circuit (cached in tiles), car sprites,
// follow/fit/free camera, sector flags, pit lane and a mini-map.
// Presentation only: positions come from the canonical race view model.

import React,{useEffect,useLayoutEffect,useMemo,useRef,useState}from "react";
import { resolveTrackLayout, trackIntelligenceProfile } from "../../domain/trackLayout.js";
import { pitBoxMixForPhase, pitLaneMixForPhase, pitLaneProgressForPhase } from "../../domain/racePitModel.js";
import { buildTrackWorld, pitPoseAtS, worldPoseAtProgress } from "../../raceview/trackWorld.js";
import { TrackTileRenderer } from "../../raceview/tileRenderer.js";
import { carSprite } from "../../raceview/carSprites.js";
import { carKey, createCarMotion } from "../../raceview/carMotion.js";
import { trackSceneryForPackage } from "../../data/trackScenery.js";
import { ControlTower, InfoRail, driverNumber, shortName, teamName, teamVisualPalette } from "../race2/RaceViewRebuild.jsx";

const MAX_PPM=14;
const FOLLOW_PPM=6;
// Closest follow zoom per playback speed. At high speed the camera eases out a
// little: more of the track is visible and far fewer new tiles are needed per
// second. The zoom the player chose is restored when playback slows down.
function followZoomCap(playbackSpeed){
  const speed=Number(playbackSpeed)||1;
  if(speed>=16)return 3;
  if(speed>=8)return 4;
  return MAX_PPM;
}
const MARKER_BELOW_PX=10; // car length on screen below which markers replace sprites
// Upper bound for the canvas backing store. High-DPI screens otherwise ask for
// 8M+ pixels per frame, which is what makes large windows stutter.
const MAX_CANVAS_PIXELS=2_600_000;
const PERF_STORAGE_KEY="f1ml.raceViewPerf";

function canvasPixelRatio(W,H){
  const device=Math.min(2,window.devicePixelRatio||1);
  const budget=Math.sqrt(MAX_CANVAS_PIXELS/Math.max(1,W*H));
  return Math.max(.75,Math.min(device,budget));
}

function readPerfOverlay(){
  try{return window.localStorage.getItem(PERF_STORAGE_KEY)==="1";}catch{return false;}
}

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number(value)||0));
const wrap01=(value)=>((value%1)+1)%1;

function lerpPose(a,b,t){
  if(!a)return b;if(!b)return a;
  const vx=(1-t)*Math.cos(a.heading)+t*Math.cos(b.heading);
  const vy=(1-t)*Math.sin(a.heading)+t*Math.sin(b.heading);
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,heading:Math.atan2(vy,vx)};
}

// World pose for one car, including the pit-lane path when it is stopping.
function carWorldPose(world,row,sample,trackLengthM,garageByTeam){
  const progress=wrap01(sample.absoluteDistanceM/Math.max(1,trackLengthM));
  const trackPose=worldPoseAtProgress(world,progress,sample.lateralOffsetM);
  const pitState=row?.pit_state;
  const lane=world.pit;
  if(!pitState?.active||!lane||lane.lane.length<2)return trackPose;
  const garage=garageByTeam.get(String(row?.team_id||""));
  const boxS=garage?garage.boxS:lane.lengthM*.5;
  const p=pitLaneProgressForPhase(pitState,{boxProgress:.5});
  if(p==null)return trackPose;
  const s=p<=.5?(p/.5)*boxS:boxS+((p-.5)/.5)*(lane.lengthM-boxS);
  const lanePose=pitPoseAtS(world,s);
  const mix=clamp(pitLaneMixForPhase(pitState),0,1);
  let pose=lerpPose(trackPose,lanePose,mix);
  const boxMix=pitBoxMixForPhase(pitState);
  if(boxMix>0&&garage){
    pose=lerpPose(pose,{x:garage.boxX,y:garage.boxY,heading:garage.boxHeading??pose.heading},boxMix);
  }
  return pose;
}

// Content signature of a polyline. The race view model is rebuilt on every
// engine update and may hand over fresh copies of the same geometry, so the
// (expensive) track world must be keyed by content, not by array identity.
function polylineSignature(points){
  if(!Array.isArray(points)||!points.length)return "none";
  const n=points.length;
  const picks=[];
  for(let k=0;k<16;k+=1){
    const point=points[Math.min(n-1,Math.floor(k*(n-1)/15))];
    picks.push(Array.isArray(point)?`${Number(point[0]).toFixed(2)},${Number(point[1]).toFixed(2)}`:"?");
  }
  return `${n}:${picks.join(";")}`;
}

// Pose for an interpolated car sample. Pit stops are blended between the two
// engine snapshots around the render time, like the track distance itself.
function sampledCarPose(world,sample,trackLengthM,garageByTeam){
  const from=sample.from||sample.row,to=sample.to||sample.row;
  if(!from?.pit_state?.active&&!to?.pit_state?.active){
    return carWorldPose(world,to,sample,trackLengthM,garageByTeam);
  }
  const a=carWorldPose(world,from,sample,trackLengthM,garageByTeam);
  const b=carWorldPose(world,to,sample,trackLengthM,garageByTeam);
  return lerpPose(a,b,clamp(sample.alpha,0,1));
}

function useTrackWorld({view,trackId,year,teamPalettes}){
  const lineRef=view?.track_geometry?.points;
  const pitRef=view?.pit_lane?.points;
  const lineKey=polylineSignature(lineRef);
  const pitKey=polylineSignature(pitRef);
  const lapM=finite(view?.track_length_m,0);
  const widthM=Math.max(7,finite(view?.track_width?.physicalWidthM,12.5));
  const teamsKey=teamPalettes.map((team)=>`${team.id}:${team.color}`).join("|");
  return useMemo(()=>{
    const resolved=resolveTrackLayout({trackId,year:finite(year,1980)});
    const pkg=resolved?.track_package||{functional:{points:lineRef||[]}};
    const scenery=trackSceneryForPackage(pkg?.package_id);
    const intelligence=resolved?.layout?trackIntelligenceProfile(resolved.layout):pkg?.intelligence||null;
    const t0=performance.now();
    const world=buildTrackWorld(pkg,{
      trackWidthM:widthM,
      seed:finite(year,1980),
      teams:teamPalettes,
      linePoints:Array.isArray(lineRef)&&lineRef.length>=3?lineRef:null,
      lapLengthM:lapM||null,
      scenery,
      pitLanePoints:Array.isArray(pitRef)&&pitRef.length>=2?pitRef:null,
      intelligence,
    });
    if(world)world.buildMs=performance.now()-t0;
    return world;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[trackId,year,lineKey,pitKey,lapM,widthM,teamsKey]);
}

// Track canvas on its own: also used by timed sessions (practice/qualifying)
// with their own timing tower. `paletteCars` lists every car of the session
// so team colours (and the track world) do not change as cars go in and out.
export function CanvasTrackViewport({
  view,cars,trackLengthM,drivers,teams,teamBrands,selectedDriverId,onSelectDriver,year,trackId,playbackRunning,playbackSpeed,playerTeamId,
  paletteCars=null,
}){
  const paletteSource=paletteCars||cars;
  const teamPalettes=useMemo(()=>{
    const ids=[...new Set((paletteSource||[]).map((car)=>String(car?.team_id||"")).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    return ids.map((id)=>{
      const palette=teamVisualPalette(teamBrands,id,year,teamName(teams,id));
      return {id,color:palette.primary,secondary:palette.secondary,accent:palette.accent};
    });
  },[paletteSource,teamBrands,teams,year]);
  const world=useTrackWorld({view,trackId,year,teamPalettes});
  const renderer=useMemo(()=>world?new TrackTileRenderer(world,{minTrackPx:5}):null,[world]);
  useEffect(()=>()=>renderer?.dispose(),[renderer]);

  const containerRef=useRef(null);
  const canvasRef=useRef(null);
  const motionRef=useRef(createCarMotion());
  const cameraRef=useRef({mode:selectedDriverId?"follow":"fit",ppm:FOLLOW_PPM,cx:0,cy:0,initialised:false});
  const [cameraMode,setCameraMode]=useState(cameraRef.current.mode);
  const screenCarsRef=useRef([]);
  const dragRef=useRef(null);

  const garageByTeam=useMemo(()=>new Map((world?.pit?.garages||[]).map((garage)=>[String(garage.teamId),garage])),[world]);
  const staticsRef=useRef(new Map());
  useMemo(()=>{
    const map=new Map();
    const paletteById=new Map(teamPalettes.map((team)=>[team.id,team]));
    for(const car of cars||[]){
      const id=carKey(car);
      const team=paletteById.get(String(car?.team_id||""))||{color:"#94a3b8",secondary:"#e2e8f0",accent:"#111827"};
      map.set(id,{
        code:shortName(drivers,car.driver_id),
        number:driverNumber(drivers,car.driver_id),
        color:team.color,secondary:team.secondary,accent:team.accent,
      });
    }
    staticsRef.current=map;
  },[cars,drivers,teamPalettes]);

  // Optional performance readout (toggle with the P key).
  const perfRef=useRef({enabled:readPerfOverlay(),frames:[],drawMs:[],commits:[]});
  useEffect(()=>{
    const onKey=(event)=>{
      if(event.key!=="p"&&event.key!=="P")return;
      const target=event.target;
      if(target&&(target.isContentEditable||["INPUT","TEXTAREA","SELECT"].includes(target.tagName)))return;
      const perf=perfRef.current;
      perf.enabled=!perf.enabled;
      try{window.localStorage.setItem(PERF_STORAGE_KEY,perf.enabled?"1":"0");}catch{/* storage unavailable */}
    };
    window.addEventListener("keydown",onKey);
    return ()=>window.removeEventListener("keydown",onKey);
  },[]);

  // Feed new snapshots to the motion smoother before the next paint.
  useLayoutEffect(()=>{
    perfRef.current.commits.push(performance.now());
    motionRef.current.update(view?.classification||[],{playbackRunning,playbackSpeed,simTimeMs:view?.canonical_time_ms});
  },[view?.classification,view?.canonical_time_ms,playbackRunning,playbackSpeed]);

  // Everything the render loop needs, refreshed on each React render.
  const sceneRef=useRef({});
  const controlMode=String(view?.current_control||"GREEN").toUpperCase();
  const yellowSectors=controlMode==="LOCAL_YELLOW"
    ?(view?.race_control_state?.restrictedSectors||[]).map((value)=>Math.round(finite(value,0))).filter((value)=>value>=1&&value<=3)
    :[];
  sceneRef.current={
    world,renderer,cars,trackLengthM,selectedDriverId:String(selectedDriverId||""),playerTeamId:String(playerTeamId||""),
    garageByTeam,year,controlMode,yellowSectors,playbackSpeed:Math.max(.05,finite(playbackSpeed,1)),
  };

  const fitCamera=(W,H)=>{
    const b=world.trackBounds;
    const ppm=Math.min(W/(b.maxX-b.minX),H/(b.maxY-b.minY));
    return {cx:(b.minX+b.maxX)/2,cy:(b.minY+b.maxY)/2,ppm};
  };

  useEffect(()=>{
    if(!world||!renderer)return undefined;
    let frame=null,alive=true;
    const canvas=canvasRef.current;
    const ctx=canvas.getContext("2d");
    const draw=(now)=>{
      if(!alive)return;
      frame=requestAnimationFrame(draw);
      const container=containerRef.current;
      if(!container)return;
      const drawStartedAt=performance.now();
      const W=container.clientWidth,H=container.clientHeight;
      if(W<2||H<2)return;
      const dpr=canvasPixelRatio(W,H);
      if(canvas.width!==Math.round(W*dpr)||canvas.height!==Math.round(H*dpr)){
        canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
        canvas.style.width=`${W}px`;canvas.style.height=`${H}px`;
      }
      const scene=sceneRef.current;
      const cam=cameraRef.current;
      // Real time since the previous frame: camera smoothing follows time,
      // not frame count, so a late frame never makes the view lurch.
      const dtS=cam.lastFrameAt==null?0:clamp((now-cam.lastFrameAt)/1000,0,.1);
      cam.lastFrameAt=now;
      const fit=fitCamera(W,H);
      const minPpm=fit.ppm*.8;
      if(!cam.initialised){cam.cx=fit.cx;cam.cy=fit.cy;cam.initialised=true;}

      // Positions for this frame.
      const samples=motionRef.current.sample(now);
      const poses=[];
      let selectedPose=null,selectedRow=null,selectedSample=null;
      for(const [id,value] of samples.entries()){
        const row=value.row;
        if(row?.retired&&row?.retirement_trackside?.visible===false)continue;
        const pose=sampledCarPose(scene.world,value,scene.trackLengthM,scene.garageByTeam);
        if(!pose)continue;
        poses.push({id,row,pose});
        if(scene.selectedDriverId&&String(row?.driver_id||"")===scene.selectedDriverId){selectedPose=pose;selectedRow=row;selectedSample=value;}
      }

      // Camera.
      let view;
      if(cam.mode==="fit"){
        view={...fit};
      }else if(cam.mode==="follow"&&selectedPose){
        // The camera is locked to the (already smooth) car position plus a
        // look-ahead vector. Only the look-ahead eases, in real time, so the
        // track scrolls exactly with the car and never shudders around it.
        const speed=finite(selectedRow?.speed_kmh,0);
        const aheadM=clamp(speed*.12,10,40);
        const hx=Math.cos(selectedPose.heading)*aheadM;
        const hy=Math.sin(selectedPose.heading)*aheadM;
        const followId=scene.selectedDriverId;
        if(!cam.followReady){
          cam.ax=hx;cam.ay=hy;
          cam.offX=cam.cx-(selectedPose.x+hx);cam.offY=cam.cy-(selectedPose.y+hy);
          cam.followId=followId;
        }else{
          const easeAhead=1-Math.exp(-dtS/.45);
          cam.ax+=(hx-cam.ax)*easeAhead;cam.ay+=(hy-cam.ay)*easeAhead;
        }
        const tx=selectedPose.x+cam.ax,ty=selectedPose.y+cam.ay;
        if(cam.followReady&&(
          cam.followId!==followId||
          Math.hypot(tx-finite(cam.prevTargetX,tx),ty-finite(cam.prevTargetY,ty))>150
        )){
          // Another car was selected (or the car jumped): glide over from
          // where the camera is instead of cutting.
          cam.offX=cam.cx-tx;cam.offY=cam.cy-ty;cam.followId=followId;
        }
        const easeOffset=Math.exp(-dtS/.3);
        cam.offX=finite(cam.offX,0)*easeOffset;cam.offY=finite(cam.offY,0)*easeOffset;
        cam.prevTargetX=tx;cam.prevTargetY=ty;
        cam.cx=tx+cam.offX;cam.cy=ty+cam.offY;
        cam.followReady=true;
        cam.ppm=clamp(cam.ppm,minPpm,MAX_PPM);
        const zoomTarget=Math.max(minPpm,Math.min(cam.ppm,followZoomCap(scene.playbackSpeed)));
        cam.followPpm=cam.followPpm==null
          ?zoomTarget
          :cam.followPpm*Math.pow(zoomTarget/cam.followPpm,1-Math.exp(-dtS/.6));
        view={cx:cam.cx,cy:cam.cy,ppm:cam.followPpm};
      }else{
        cam.ppm=clamp(cam.ppm,minPpm,MAX_PPM);
        view={cx:cam.cx,cy:cam.cy,ppm:cam.ppm};
      }
      if(cam.mode!=="follow"){cam.followReady=false;cam.followPpm=null;}

      ctx.setTransform(dpr,0,0,dpr,0,0);
      scene.renderer.draw(ctx,view,W,H);

      const ppm=view.ppm;
      const ox=view.cx-W/2/ppm,oy=view.cy-H/2/ppm;
      const toScreen=(x,y)=>[(x-ox)*ppm,(y-oy)*ppm];
      const w=scene.world;

      // Local yellow: tint the affected sector(s).
      if(scene.yellowSectors.length){
        const n=w.samples.length;
        const bounds=[w.startFinishIndex,...w.sectorBoundaries,w.startFinishIndex+n];
        ctx.save();
        ctx.lineJoin="round";ctx.lineCap="round";
        ctx.strokeStyle="rgba(250,204,21,.38)";
        ctx.lineWidth=Math.max(8,w.trackWidthM*1.6*ppm);
        for(const sector of scene.yellowSectors){
          const from=bounds[sector-1],to=bounds[sector]<from?bounds[sector]+n:bounds[sector];
          ctx.beginPath();
          for(let k=from;k<=to;k+=2){
            const s=w.samples[((k%n)+n)%n];
            const [x,y]=toScreen(s.x,s.y);
            if(k===from)ctx.moveTo(x,y);else ctx.lineTo(x,y);
          }
          ctx.stroke();
        }
        ctx.restore();
      }

      // Grid boxes from the engine's start positions.
      if(ppm>1.4){
        ctx.save();
        ctx.strokeStyle="rgba(245,245,240,.8)";
        ctx.lineWidth=Math.max(1,.22*ppm);
        for(const car of scene.cars||[]){
          const startOffset=Number(car?.grid_start_offset_m),lane=Number(car?.grid_lane_offset_m);
          if(!Number.isFinite(startOffset)||!Number.isFinite(lane))continue;
          const pose=worldPoseAtProgress(w,wrap01(startOffset/Math.max(1,scene.trackLengthM)),lane);
          const [x,y]=toScreen(pose.x,pose.y);
          if(x<-40||y<-40||x>W+40||y>H+40)continue;
          ctx.save();ctx.translate(x,y);ctx.rotate(pose.heading);ctx.scale(ppm,ppm);
          ctx.lineWidth=.22;
          ctx.beginPath();
          ctx.moveTo(2.7,-1.4);ctx.lineTo(2.7,1.4);ctx.moveTo(2.7,-1.4);ctx.lineTo(.6,-1.4);ctx.moveTo(2.7,1.4);ctx.lineTo(.6,1.4);
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }

      // Cars: painted sprites up close, team-coloured markers further out.
      const screenCars=[];
      const sampleSprite=carSprite({year:scene.year});
      const markerMode=sampleSprite.carLengthM*ppm<MARKER_BELOW_PX;
      // Draw the selected car last so it sits on top.
      poses.sort((a,b)=>(String(a.row?.driver_id)===scene.selectedDriverId)-(String(b.row?.driver_id)===scene.selectedDriverId));
      for(const {id,row,pose} of poses){
        const [x,y]=toScreen(pose.x,pose.y);
        if(x<-60||y<-60||x>W+60||y>H+60)continue;
        const info=staticsRef.current.get(id)||{code:"?",color:"#94a3b8",secondary:"#e2e8f0",accent:"#111"};
        const selected=String(row?.driver_id||"")===scene.selectedDriverId;
        const mine=String(row?.team_id||"")===scene.playerTeamId;
        screenCars.push({x,y,driverId:String(row?.driver_id||"")});
        if(markerMode){
          const r=selected?6.5:mine?5.5:4.5;
          ctx.beginPath();ctx.arc(x,y,r+2,0,Math.PI*2);ctx.fillStyle="rgba(5,7,11,.45)";ctx.fill();
          ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=row?.retired?"#64748b":info.color;ctx.fill();
          ctx.lineWidth=selected||mine?2:1;ctx.strokeStyle=selected?"#fff":mine?"#67e8f9":"#05070b";ctx.stroke();
          if(selected||mine||finite(row?.position,99)<=3){
            ctx.font="900 11px system-ui, sans-serif";ctx.lineWidth=3;ctx.strokeStyle="rgba(5,7,11,.85)";
            ctx.strokeText(info.code,x+r+4,y+4);ctx.fillStyle=selected?"#fff":mine?"#cffafe":"#f1f5f9";ctx.fillText(info.code,x+r+4,y+4);
          }
          continue;
        }
        const sprite=carSprite({year:scene.year,primary:info.color,secondary:info.secondary,accent:info.accent,number:info.number,retired:Boolean(row?.retired)});
        if(selected){
          ctx.beginPath();ctx.arc(x,y,Math.max(14,sprite.carLengthM*ppm*.75),0,Math.PI*2);
          ctx.fillStyle="rgba(255,255,255,.08)";ctx.fill();
          ctx.lineWidth=2;ctx.strokeStyle="rgba(255,255,255,.9)";ctx.stroke();
        }
        ctx.save();
        ctx.translate(x,y);ctx.rotate(pose.heading);
        ctx.drawImage(sprite.canvas,-sprite.lengthM*ppm/2,-sprite.widthM*ppm/2,sprite.lengthM*ppm,sprite.widthM*ppm);
        ctx.restore();
        if(ppm>=3&&(selected||mine)){
          const label=info.code;
          ctx.font="800 11px system-ui, sans-serif";
          const tw=ctx.measureText(label).width+10;
          const lx=x-tw/2,ly=y-sprite.widthM*ppm-22;
          ctx.fillStyle=selected?"rgba(255,255,255,.92)":"rgba(8,47,73,.9)";
          ctx.fillRect(lx,ly,tw,16);
          ctx.fillStyle=selected?"#0b0d10":"#cffafe";
          ctx.fillText(label,lx+5,ly+12);
        }
      }
      screenCarsRef.current=screenCars;

      // Mini-map (bottom left) whenever the camera is not already showing everything.
      if(cam.mode!=="fit"){
        const mw=200,mh=120,mx=12,my=H-mh-12;
        const b=w.trackBounds;
        const s=Math.min((mw-16)/(b.maxX-b.minX),(mh-16)/(b.maxY-b.minY));
        const mox=mx+(mw-(b.maxX-b.minX)*s)/2,moy=my+(mh-(b.maxY-b.minY)*s)/2;
        const m=(px,py)=>[mox+(px-b.minX)*s,moy+(py-b.minY)*s];
        ctx.save();
        ctx.fillStyle="rgba(8,12,18,.55)";ctx.fillRect(mx,my,mw,mh);
        ctx.strokeStyle="rgba(235,235,230,.85)";ctx.lineWidth=3;ctx.lineJoin="round";
        ctx.beginPath();
        w.samples.forEach((p,k)=>{if(k%4)return;const [qx,qy]=m(p.x,p.y);if(k===0)ctx.moveTo(qx,qy);else ctx.lineTo(qx,qy);});
        ctx.closePath();ctx.stroke();
        // Camera footprint.
        const [vx0,vy0]=m(ox,oy),[vx1,vy1]=m(ox+W/ppm,oy+H/ppm);
        ctx.strokeStyle="rgba(103,232,249,.7)";ctx.lineWidth=1;ctx.strokeRect(vx0,vy0,vx1-vx0,vy1-vy0);
        for(const {id,row,pose} of poses){
          const info=staticsRef.current.get(id);
          const [qx,qy]=m(pose.x,pose.y);
          const selected=String(row?.driver_id||"")===scene.selectedDriverId;
          ctx.beginPath();ctx.arc(qx,qy,selected?4:2.6,0,Math.PI*2);
          ctx.fillStyle=info?.color||"#94a3b8";ctx.fill();
          ctx.lineWidth=1;ctx.strokeStyle=selected?"#fff":"rgba(0,0,0,.6)";ctx.stroke();
        }
        ctx.restore();
      }
      cam.lastView={...view,W,H};

      // Prepare the road ahead of a followed car while the frame has time to
      // spare, so fast playback never runs into unpainted tiles.
      if(cam.mode==="follow"&&selectedSample&&performance.now()-drawStartedAt<8){
        const speedMs=Math.max(20,finite(selectedRow?.speed_kmh,0)/3.6);
        const horizonM=Math.min(1500,speedMs*scene.playbackSpeed*1.5+120);
        const stepM=Math.max(40,Math.min(W,H)/ppm/2);
        const centres=[];
        for(let d=stepM;d<=horizonM;d+=stepM){
          const ahead=worldPoseAtProgress(w,wrap01((selectedSample.absoluteDistanceM+d)/Math.max(1,scene.trackLengthM)),0);
          centres.push({x:ahead.x+finite(cam.ax,0),y:ahead.y+finite(cam.ay,0)});
        }
        scene.renderer.warm(centres,{ppm,W,H,budgetMs:3});
      }

      const perf=perfRef.current;
      const drawMs=performance.now()-drawStartedAt;
      perf.frames.push(now);perf.drawMs.push(drawMs);
      while(perf.frames.length&&now-perf.frames[0]>1000){perf.frames.shift();perf.drawMs.shift();}
      while(perf.commits.length&&now-perf.commits[0]>1000)perf.commits.shift();
      if(perf.enabled){
        const avg=perf.drawMs.reduce((sum,value)=>sum+value,0)/Math.max(1,perf.drawMs.length);
        const worst=Math.max(0,...perf.drawMs);
        const lines=[
          `${perf.frames.length} fps`,
          `draw ${avg.toFixed(1)} ms (max ${worst.toFixed(0)})`,
          `engine updates ${perf.commits.length}/s`,
          `canvas ${Math.round(W*dpr)}x${Math.round(H*dpr)} @${dpr.toFixed(2)}`,
        ];
        ctx.save();
        ctx.font="700 11px ui-monospace, monospace";
        const boxW=200,boxH=lines.length*15+10,bx=W-boxW-12,by=48;
        ctx.fillStyle="rgba(5,7,11,.78)";ctx.fillRect(bx,by,boxW,boxH);
        ctx.fillStyle="#a7f3d0";
        lines.forEach((line,index)=>ctx.fillText(line,bx+8,by+18+index*15));
        ctx.restore();
      }
    };
    frame=requestAnimationFrame(draw);
    return ()=>{alive=false;if(frame!=null)cancelAnimationFrame(frame);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[world,renderer]);

  // Interaction: wheel zoom, drag to pan, click to select.
  useEffect(()=>{
    const node=containerRef.current;
    if(!node)return undefined;
    const onWheel=(event)=>{
      event.preventDefault();
      const cam=cameraRef.current;
      const last=cam.lastView;
      if(!last)return;
      const factor=event.deltaY<0?1.15:1/1.15;
      if(cam.mode==="fit"){cam.mode=sceneRef.current.selectedDriverId?"follow":"free";cam.cx=last.cx;cam.cy=last.cy;cam.ppm=last.ppm;setCameraMode(cam.mode);}
      if(cam.mode==="free"){
        // Zoom around the cursor.
        const rect=node.getBoundingClientRect();
        const sx=event.clientX-rect.left,sy=event.clientY-rect.top;
        const wx=last.cx+(sx-last.W/2)/last.ppm,wy=last.cy+(sy-last.H/2)/last.ppm;
        const next=clamp(cam.ppm*factor,.05,MAX_PPM);
        cam.cx=wx-(sx-last.W/2)/next;cam.cy=wy-(sy-last.H/2)/next;cam.ppm=next;
      }else cam.ppm=clamp(cam.ppm*factor,.05,MAX_PPM);
    };
    const onDown=(event)=>{dragRef.current={x:event.clientX,y:event.clientY,moved:false};};
    const onMove=(event)=>{
      const drag=dragRef.current;
      if(!drag)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.moved&&Math.hypot(dx,dy)<4)return;
      const cam=cameraRef.current,last=cam.lastView;
      if(!last)return;
      if(!drag.moved){drag.moved=true;cam.mode="free";cam.cx=last.cx;cam.cy=last.cy;cam.ppm=last.ppm;setCameraMode("free");}
      cam.cx-=dx/cam.ppm;cam.cy-=dy/cam.ppm;
      drag.x=event.clientX;drag.y=event.clientY;
    };
    const onUp=(event)=>{
      const drag=dragRef.current;
      dragRef.current=null;
      if(!drag||drag.moved)return;
      const rect=node.getBoundingClientRect();
      const sx=event.clientX-rect.left,sy=event.clientY-rect.top;
      let best=null,bestD=18;
      for(const car of screenCarsRef.current){
        const d=Math.hypot(car.x-sx,car.y-sy);
        if(d<bestD){bestD=d;best=car;}
      }
      if(best){
        onSelectDriverRef.current?.(best.driverId);
        const cam=cameraRef.current;
        if(cam.mode!=="follow"){
          const last=cam.lastView;
          if(last){cam.cx=last.cx;cam.cy=last.cy;cam.ppm=Math.max(last.ppm,FOLLOW_PPM*.7);}
          cam.mode="follow";setCameraMode("follow");
        }
      }
    };
    node.addEventListener("wheel",onWheel,{passive:false});
    node.addEventListener("pointerdown",onDown);
    window.addEventListener("pointermove",onMove);
    window.addEventListener("pointerup",onUp);
    return ()=>{
      node.removeEventListener("wheel",onWheel);
      node.removeEventListener("pointerdown",onDown);
      window.removeEventListener("pointermove",onMove);
      window.removeEventListener("pointerup",onUp);
    };
  },[]);
  const onSelectDriverRef=useRef(onSelectDriver);
  onSelectDriverRef.current=onSelectDriver;

  // Selecting from the timing tower switches to follow.
  const lastSelectedRef=useRef(selectedDriverId);
  useEffect(()=>{
    if(selectedDriverId&&selectedDriverId!==lastSelectedRef.current){
      const cam=cameraRef.current;
      if(cam.mode!=="follow"){
        const last=cam.lastView;
        if(last){cam.cx=last.cx;cam.cy=last.cy;cam.ppm=Math.max(last.ppm,FOLLOW_PPM*.7);}
        cam.mode="follow";setCameraMode("follow");
      }
    }
    lastSelectedRef.current=selectedDriverId;
  },[selectedDriverId]);

  const setMode=(mode)=>{
    const cam=cameraRef.current;
    const last=cam.lastView;
    if(mode!=="fit"&&last&&cam.mode==="fit"){cam.cx=last.cx;cam.cy=last.cy;cam.ppm=mode==="follow"?FOLLOW_PPM:last.ppm;}
    cam.mode=mode;setCameraMode(mode);
  };
  const zoomBy=(factor)=>{
    const cam=cameraRef.current;
    if(cam.mode==="fit")setMode(selectedDriverId?"follow":"free");
    cam.ppm=clamp(cam.ppm*factor,.05,MAX_PPM);
  };

  const trackState=view?.track_state||{};
  const rain=clamp(trackState?.rain_intensity,0,1);
  const controlLabel=controlMode==="LOCAL_YELLOW"&&yellowSectors.length
    ?`LOCAL YELLOW · S${yellowSectors.join("/")}`
    :controlMode.replaceAll("_"," ");
  const hasSelected=Boolean(selectedDriverId&&(cars||[]).some((car)=>String(car?.driver_id||"")===String(selectedDriverId)));

  return <div ref={containerRef} className="relative min-h-0 select-none overflow-hidden bg-[#6f7a3f]" style={{touchAction:"none",cursor:"grab"}}>
    <canvas ref={canvasRef} className="absolute inset-0 block"/>
    {!world?<div className="absolute inset-0 flex items-center justify-center bg-[#182018] text-sm text-slate-400">Track geometry unavailable.</div>:null}
    <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
      <span className={"rounded border px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] "+(controlMode==="GREEN"?"border-emerald-400/30 bg-black/55 text-emerald-200":"border-amber-300/40 bg-black/60 text-amber-200")}>{controlLabel}</span>
      <span className="rounded border border-white/10 bg-black/55 px-2 py-1 text-[9px] font-semibold text-slate-200">Lap {finite(view?.current_lap,1)}/{view?.total_laps??"—"}</span>
      <span className="rounded border border-white/10 bg-black/55 px-2 py-1 text-[9px] font-semibold text-slate-300">{playbackRunning?`${playbackSpeed}× live`:"paused"}</span>
      {rain>0.02?<span className="rounded border border-sky-300/20 bg-black/55 px-2 py-1 text-[9px] font-semibold text-sky-100">RAIN {Math.round(rain*100)}%</span>:null}
    </div>
    <div className="absolute right-3 top-3 z-30 flex items-center gap-1 rounded border border-white/15 bg-black/60 p-1">
      <button type="button" onClick={()=>setMode("fit")} className={"rounded px-2 py-1 text-[9px] font-black "+(cameraMode==="fit"?"bg-white text-black":"text-slate-300")}>FIT</button>
      <button type="button" disabled={!hasSelected} onClick={()=>setMode("follow")} className={"rounded px-2 py-1 text-[9px] font-black "+(cameraMode==="follow"?"bg-cyan-300 text-black":"text-slate-300 disabled:opacity-30")}>FOLLOW</button>
      <button type="button" onClick={()=>zoomBy(1/1.25)} className="rounded px-2 py-1 text-[10px] font-black text-slate-300">−</button>
      <button type="button" onClick={()=>zoomBy(1.25)} className="rounded px-2 py-1 text-[10px] font-black text-slate-300">+</button>
    </div>
    {["VSC","SAFETY_CAR","RED_FLAG"].includes(controlMode)?<div className={
      "pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded border px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.18em] shadow-lg "+
      (controlMode==="RED_FLAG"?"border-rose-200/40 bg-rose-700/90 text-white":"border-amber-200/40 bg-amber-500/90 text-black")
    }>{controlLabel}</div>:null}
  </div>;
}

export default function RaceViewCanvas({
  view,trackId,year,drivers=[],teams=[],teamBrands=[],playerTeamId="",selectedDriverId="",onSelectDriver,
  playbackRunning=false,playbackSpeed=1,forecastMessage="",
}){
  const cars=useMemo(()=>Array.isArray(view?.classification)?view.classification:[],[view?.classification]);
  const sortedCars=useMemo(()=>cars.slice().sort((a,b)=>finite(a?.position,999)-finite(b?.position,999)),[cars]);
  const trackLengthM=Math.max(1,finite(view?.track_length_m,1));
  return <div className="grid h-[calc(100vh-145px)] min-h-[650px] overflow-hidden rounded-lg border border-white/10 bg-[#080d13] lg:grid-cols-[330px_minmax(0,1fr)_300px]">
    <ControlTower
      cars={sortedCars}
      playerTeamId={playerTeamId}
      selectedDriverId={selectedDriverId}
      onSelectDriver={onSelectDriver}
      drivers={drivers}
      teams={teams}
      currentLap={finite(view?.current_lap,1)}
      totalLaps={view?.total_laps}
    />
    <CanvasTrackViewport
      view={view}
      cars={sortedCars}
      trackLengthM={trackLengthM}
      drivers={drivers}
      teams={teams}
      teamBrands={teamBrands}
      selectedDriverId={selectedDriverId}
      onSelectDriver={onSelectDriver}
      year={year}
      trackId={trackId}
      playbackRunning={playbackRunning}
      playbackSpeed={playbackSpeed}
      playerTeamId={playerTeamId}
    />
    <InfoRail
      view={view}
      cars={sortedCars}
      drivers={drivers}
      selectedDriverId={selectedDriverId}
      forecastMessage={forecastMessage}
    />
  </div>;
}
