// src/components/raceview/RaceViewCanvas.jsx
// Canvas race view: painted top-down circuit (cached in tiles), car sprites,
// follow/fit/free camera, sector flags, pit lane and a mini-map.
// Presentation only: positions come from the canonical race view model.

import React,{useEffect,useLayoutEffect,useMemo,useRef,useState}from "react";
import { resolveTrackLayout, trackIntelligenceProfile } from "../../domain/trackLayout.js";
import { pitBoxMixForPhase, pitLaneMixForPhase, pitLaneProgressForPhase } from "../../domain/racePitModel.js";
import { buildTrackWorld, pitPoseAtS, worldPoseAtProgress } from "../../raceview/trackWorld.js";
import { TrackTileRenderer } from "../../raceview/tileRenderer.js";
import { fitOutline, fitView, rotatedExtents, screenDeltaToWorld, screenToWorld, worldToScreen } from "../../raceview/cameraFit.js";
import { carSprite } from "../../raceview/carSprites.js";
import { carKey, createCarMotion } from "../../raceview/carMotion.js";
import { trackSceneryForPackage } from "../../data/trackScenery.js";
import { driverName, driverNumber, shortName, teamName, teamVisualPalette } from "../race2/RaceViewRebuild.jsx";
import { HudConditions, HudTower, SessionHud, TyreDot, formatLap } from "../session/hud/SessionHud.jsx";
import { RaceDriverCard } from "../session/hud/RaceDriverCard.jsx";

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

// Battle camera: cars closer than this (metres along the lap) are a battle.
const BATTLE_RANGE_M=90;
// Auto director: how long one shot lasts (real seconds).
const DIRECTOR_SHOT_S=8;

// On-track cars in lap order, for the battle camera and the auto director.
function trackOrder(poses,samples,trackLengthM){
  const L=Math.max(1,trackLengthM);
  const rows=[];
  for(const entry of poses){
    const row=entry.row;
    if(row?.retired||row?.pit_state?.active)continue;
    const sample=samples.get(entry.id);
    const d=((finite(sample?.absoluteDistanceM,0)%L)+L)%L;
    rows.push({...entry,driverId:String(row?.driver_id||""),d,speed:finite(row?.speed_kmh,0)/3.6});
  }
  rows.sort((a,b)=>a.d-b.d);
  return rows;
}

// Closest pair of cars on track; player cars and the front of the field
// count as closer so the camera prefers the battles that matter.
function bestBattle(order,{playerTeamId,trackLengthM}){
  if(order.length<2)return null;
  const L=Math.max(1,trackLengthM);
  let best=null;
  for(let index=0;index<order.length;index+=1){
    const back=order[index];
    const front=order[(index+1)%order.length];
    if(front===back)continue;
    const gap=((front.d-back.d)%L+L)%L;
    if(gap>BATTLE_RANGE_M)continue;
    const mine=[back,front].some((car)=>String(car.row?.team_id||"")===playerTeamId);
    const top=Math.min(finite(back.row?.position,99),finite(front.row?.position,99));
    const score=gap-(mine?25:0)-(top<=5?10:0);
    if(!best||score<best.score)best={ids:[front.driverId,back.driverId],gap,score};
  }
  return best;
}

// Track canvas on its own: also used by timed sessions (practice/qualifying)
// with their own timing tower. `paletteCars` lists every car of the session
// so team colours (and the track world) do not change as cars go in and out.
//
// HUD options: `chrome=false` hides the built-in badges and camera buttons
// (the HUD draws its own and drives the camera through `cameraApiRef`);
// `fitInsets` keeps the fitted track clear of overlay panels; `labelMode` is
// auto / all / mine / none; `minimap` places the mini-map.
export function CanvasTrackViewport({
  view,cars,trackLengthM,drivers,teams,teamBrands,selectedDriverId,onSelectDriver,year,trackId,playbackRunning,playbackSpeed,playerTeamId,
  paletteCars=null,
  chrome=true,
  cameraApiRef=null,
  onCameraModeChange=null,
  fitInsets=null,
  labelMode="auto",
  minimap=null,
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
  const fitCacheRef=useRef({});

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
    insets:{left:0,right:0,top:0,bottom:0,...(fitInsets||{})},
    labelMode:String(labelMode||"auto"),
    minimap:minimap||{corner:"bottom-left",offset:12},
  };

  // Fit the track into the part of the canvas not covered by HUD panels.
  // The layout keeps its shape (one uniform scale); when the circuit is much
  // taller than the screen is wide, the whole picture is turned instead so it
  // fills the frame.
  const fitCamera=(W,H)=>{
    const inset=sceneRef.current.insets;
    const key=`${Math.round(W)}x${Math.round(H)}:${inset.left}:${inset.right}:${inset.top}:${inset.bottom}`;
    const cache=fitCacheRef.current;
    if(cache.world===world&&cache.key===key)return cache.view;
    if(!world.fitOutline)world.fitOutline=fitOutline(world);
    const view=fitView(world.fitOutline,W,H,inset);
    fitCacheRef.current={world,key,view};
    return view;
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
      // Capped at half a second so a slow machine still catches up quickly.
      const dtS=cam.lastFrameAt==null?0:clamp((now-cam.lastFrameAt)/1000,0,.5);
      cam.lastFrameAt=now;
      const fit=fitCamera(W,H);
      const minPpm=fit.ppm*.8;
      if(!cam.initialised){cam.cx=fit.cx;cam.cy=fit.cy;cam.initialised=true;}
      // Every camera mode shares the fitted orientation, so zooming in or
      // following a car never spins the map.
      cam.rot=fit.rot;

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

      // Camera targets: the selected car (follow), the closest battle, or
      // whatever the auto director is showing.
      let targets=null;
      let caption=null;
      if(cam.mode==="follow"&&selectedPose){
        targets=[{pose:selectedPose,row:selectedRow}];
      }else if(cam.mode==="battle"||cam.mode==="auto"){
        const order=trackOrder(poses,samples,scene.trackLengthM);
        const byId=new Map(order.map((car)=>[car.driverId,car]));
        const nowS=now/1000;
        if(cam.mode==="battle"){
          const kept=cam.battleIds&&cam.battleIds.every((id)=>byId.has(id))
            ?Math.hypot(byId.get(cam.battleIds[0]).pose.x-byId.get(cam.battleIds[1]).pose.x,byId.get(cam.battleIds[0]).pose.y-byId.get(cam.battleIds[1]).pose.y)
            :Infinity;
          if(kept>BATTLE_RANGE_M*1.6||nowS>finite(cam.battleUntil,0)){
            const battle=bestBattle(order,{playerTeamId:scene.playerTeamId,trackLengthM:scene.trackLengthM});
            if(battle&&(kept>BATTLE_RANGE_M*1.6||battle.ids.join()!==String(cam.battleIds))){cam.battleIds=battle.ids;}
            else if(!battle&&kept>BATTLE_RANGE_M*1.6)cam.battleIds=null;
            cam.battleUntil=nowS+4;
          }
          const ids=cam.battleIds||[];
          targets=ids.map((id)=>byId.get(id)).filter(Boolean);
          caption=targets.length===2
            ?`BATTLE · ${(staticsRef.current.get(targets[0].id)||{}).code||"?"} – ${(staticsRef.current.get(targets[1].id)||{}).code||"?"}`
            :"BATTLE · no cars close together";
        }else{
          const director=cam.director||(cam.director={shot:null,until:0,turn:0});
          const valid=director.shot&&director.shot.ids.every((id)=>byId.has(id));
          if(!valid||nowS>director.until){
            const battle=bestBattle(order,{playerTeamId:scene.playerTeamId,trackLengthM:scene.trackLengthM});
            const mine=order.filter((car)=>String(car.row?.team_id||"")===scene.playerTeamId);
            director.turn+=1;
            if(battle&&battle.gap<40&&director.turn%3!==0){
              director.shot={kind:"battle",ids:battle.ids};
            }else if(mine.length){
              director.shot={kind:"car",ids:[mine[director.turn%mine.length].driverId]};
            }else if(battle){
              director.shot={kind:"battle",ids:battle.ids};
            }else if(order.length){
              const leader=order.slice().sort((a,b)=>finite(a.row?.position,99)-finite(b.row?.position,99))[0];
              director.shot={kind:"car",ids:[leader.driverId]};
            }else director.shot=null;
            director.until=nowS+DIRECTOR_SHOT_S;
          }
          targets=(director.shot?.ids||[]).map((id)=>byId.get(id)).filter(Boolean);
          const codes=targets.map((car)=>(staticsRef.current.get(car.id)||{}).code||"?");
          caption=director.shot?.kind==="battle"&&codes.length===2?`AUTO · battle ${codes[0]} – ${codes[1]}`:codes.length?`AUTO · ${codes[0]}`:"AUTO";
        }
      }

      const shotIds=new Set((targets||[]).map((target)=>String(target.row?.driver_id||"")));
      let view;
      if(cam.mode==="fit"){
        view={...fit};
      }else if(targets&&targets.length){
        // The camera is locked to the (already smooth) target position plus
        // a look-ahead for a single car. Only the look-ahead and the glide
        // after a target change ease, in real time, so the track scrolls
        // exactly with the cars and never shudders around them.
        let tx=0,ty=0;
        for(const target of targets){tx+=target.pose.x;ty+=target.pose.y;}
        tx/=targets.length;ty/=targets.length;
        let hx=0,hy=0;
        if(targets.length===1){
          const speed=finite(targets[0].row?.speed_kmh,0);
          const aheadM=clamp(speed*.12,10,40);
          hx=Math.cos(targets[0].pose.heading)*aheadM;
          hy=Math.sin(targets[0].pose.heading)*aheadM;
        }
        const targetKey=targets.map((target)=>String(target.row?.driver_id||"")).join("|");
        if(!cam.followReady){
          cam.ax=hx;cam.ay=hy;
          cam.offX=cam.cx-(tx+hx);cam.offY=cam.cy-(ty+hy);
          cam.followId=targetKey;
        }else{
          const easeAhead=1-Math.exp(-dtS/.45);
          cam.ax+=(hx-cam.ax)*easeAhead;cam.ay+=(hy-cam.ay)*easeAhead;
        }
        const fx=tx+cam.ax,fy=ty+cam.ay;
        if(cam.followReady&&(
          cam.followId!==targetKey||
          Math.hypot(fx-finite(cam.prevTargetX,fx),fy-finite(cam.prevTargetY,fy))>150
        )){
          // Another target: glide over from where the camera is instead of cutting.
          cam.offX=cam.cx-fx;cam.offY=cam.cy-fy;cam.followId=targetKey;
        }
        const easeOffset=Math.exp(-dtS/(cam.mode==="follow"?.3:.7));
        cam.offX=finite(cam.offX,0)*easeOffset;cam.offY=finite(cam.offY,0)*easeOffset;
        cam.prevTargetX=fx;cam.prevTargetY=fy;
        cam.cx=fx+cam.offX;cam.cy=fy+cam.offY;
        cam.followReady=true;
        cam.ppm=clamp(cam.ppm,minPpm,MAX_PPM);
        let zoomTarget;
        if(targets.length>1){
          // Keep both cars in shot with room around them.
          const spread=Math.max(25,Math.hypot(targets[0].pose.x-targets[1].pose.x,targets[0].pose.y-targets[1].pose.y));
          zoomTarget=clamp(Math.min(W,H)*.42/spread*finite(cam.zoomBias,1),minPpm,MAX_PPM*.7);
        }else zoomTarget=cam.mode==="follow"?cam.ppm:FOLLOW_PPM*finite(cam.zoomBias,1);
        zoomTarget=Math.max(minPpm,Math.min(zoomTarget,followZoomCap(scene.playbackSpeed)));
        cam.followPpm=cam.followPpm==null
          ?zoomTarget
          :cam.followPpm*Math.pow(zoomTarget/cam.followPpm,1-Math.exp(-dtS/.6));
        view={cx:cam.cx,cy:cam.cy,ppm:cam.followPpm,rot:cam.rot};
      }else if(cam.mode==="battle"||cam.mode==="auto"){
        // Nothing to show yet: hold the fitted view.
        cam.followReady=false;cam.followPpm=null;
        view={...fit};
      }else{
        cam.ppm=clamp(cam.ppm,minPpm,MAX_PPM);
        view={cx:cam.cx,cy:cam.cy,ppm:cam.ppm,rot:cam.rot};
      }
      if(cam.mode==="fit"||cam.mode==="free"||(cam.mode==="follow"&&!selectedPose)){cam.followReady=false;cam.followPpm=null;}
      if(view===fit||cam.mode==="fit"){cam.cx=view.cx;cam.cy=view.cy;}

      ctx.setTransform(dpr,0,0,dpr,0,0);
      scene.renderer.draw(ctx,view,W,H);

      const ppm=view.ppm;
      const rot=finite(view.rot,0);
      const toScreen=(x,y)=>worldToScreen(view,W,H,x,y);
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
          ctx.save();ctx.translate(x,y);ctx.rotate(pose.heading+rot);ctx.scale(ppm,ppm);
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
          const labelled=scene.labelMode==="all"||selected||shotIds.has(String(row?.driver_id||""))||
            (scene.labelMode!=="none"&&mine)||
            (scene.labelMode==="auto"&&finite(row?.position,99)<=3);
          if(labelled){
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
        ctx.translate(x,y);ctx.rotate(pose.heading+rot);
        ctx.drawImage(sprite.canvas,-sprite.lengthM*ppm/2,-sprite.widthM*ppm/2,sprite.lengthM*ppm,sprite.widthM*ppm);
        ctx.restore();
        if(ppm>=3&&(selected||shotIds.has(String(row?.driver_id||""))||scene.labelMode==="all"||(scene.labelMode!=="none"&&mine))){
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
      if(cam.mode!=="fit"&&scene.minimap.corner!=="none"){
        const mw=200,mh=120;
        const mapOffset=finite(scene.minimap.offset,12);
        const mx=scene.minimap.corner==="top-right"?W-mw-12:12;
        const my=scene.minimap.corner==="top-right"?mapOffset:H-mh-mapOffset;
        // Same orientation as the main view.
        if(!w.fitOutline)w.fitOutline=fitOutline(w);
        const b=rotatedExtents(w.fitOutline,rot);
        const s=Math.min((mw-16)/(b.maxU-b.minU),(mh-16)/(b.maxV-b.minV));
        const mox=mx+(mw-(b.maxU-b.minU)*s)/2,moy=my+(mh-(b.maxV-b.minV)*s)/2;
        const rc=Math.cos(rot),rs=Math.sin(rot);
        const m=(px,py)=>[mox+(rc*px-rs*py-b.minU)*s,moy+(rs*px+rc*py-b.minV)*s];
        ctx.save();
        ctx.fillStyle="rgba(8,12,18,.55)";ctx.fillRect(mx,my,mw,mh);
        ctx.strokeStyle="rgba(235,235,230,.85)";ctx.lineWidth=3;ctx.lineJoin="round";
        ctx.beginPath();
        w.samples.forEach((p,k)=>{if(k%4)return;const [qx,qy]=m(p.x,p.y);if(k===0)ctx.moveTo(qx,qy);else ctx.lineTo(qx,qy);});
        ctx.closePath();ctx.stroke();
        // Camera footprint.
        ctx.strokeStyle="rgba(103,232,249,.7)";ctx.lineWidth=1;
        ctx.beginPath();
        [[0,0],[W,0],[W,H],[0,H]].forEach(([sx,sy],index)=>{
          const [qx,qy]=m(...screenToWorld(view,W,H,sx,sy));
          if(index)ctx.lineTo(qx,qy);else ctx.moveTo(qx,qy);
        });
        ctx.closePath();ctx.stroke();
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
      if(caption){
        ctx.save();
        ctx.font="900 11px system-ui, sans-serif";
        const tw=ctx.measureText(caption).width+20;
        const cx0=(scene.insets.left+(W-scene.insets.right))/2-tw/2;
        ctx.fillStyle="rgba(5,7,11,.72)";ctx.fillRect(cx0,10,tw,22);
        ctx.fillStyle="#fde68a";ctx.fillText(caption,cx0+10,25);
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
        const rc=Math.abs(Math.cos(rot)),rs=Math.abs(Math.sin(rot));
        scene.renderer.warm(centres,{ppm,W:W*rc+H*rs,H:W*rs+H*rc,budgetMs:3});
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
        const [wx,wy]=screenToWorld(last,last.W,last.H,sx,sy);
        const next=clamp(cam.ppm*factor,.05,MAX_PPM);
        const [dx,dy]=screenDeltaToWorld({ppm:next,rot:last.rot},sx-last.W/2,sy-last.H/2);
        cam.cx=wx-dx;cam.cy=wy-dy;cam.ppm=next;
      }else{
        cam.ppm=clamp(cam.ppm*factor,.05,MAX_PPM);
        cam.zoomBias=clamp(finite(cam.zoomBias,1)*factor,.4,3);
      }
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
      const [wdx,wdy]=screenDeltaToWorld({ppm:cam.ppm,rot:cam.rot},dx,dy);
      cam.cx-=wdx;cam.cy-=wdy;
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
    if(mode==="auto")cam.director=null;
    if(mode==="battle"){cam.battleIds=null;cam.battleUntil=0;}
    cam.mode=mode;setCameraMode(mode);
  };
  const zoomBy=(factor)=>{
    const cam=cameraRef.current;
    if(cam.mode==="fit")setMode(selectedDriverId?"follow":"free");
    cam.ppm=clamp(cam.ppm*factor,.05,MAX_PPM);
    cam.zoomBias=clamp(finite(cam.zoomBias,1)*factor,.4,3);
  };
  if(cameraApiRef)cameraApiRef.current={setMode,zoomBy,mode:cameraMode};
  const onCameraModeChangeRef=useRef(onCameraModeChange);
  onCameraModeChangeRef.current=onCameraModeChange;
  useEffect(()=>{onCameraModeChangeRef.current?.(cameraMode);},[cameraMode]);

  const trackState=view?.track_state||{};
  const rain=clamp(trackState?.rain_intensity,0,1);
  const controlLabel=controlMode==="LOCAL_YELLOW"&&yellowSectors.length
    ?`LOCAL YELLOW · S${yellowSectors.join("/")}`
    :controlMode.replaceAll("_"," ");
  const hasSelected=Boolean(selectedDriverId&&(cars||[]).some((car)=>String(car?.driver_id||"")===String(selectedDriverId)));

  return <div ref={containerRef} className="relative min-h-0 select-none overflow-hidden bg-[#6f7a3f]" style={{touchAction:"none",cursor:"grab"}}>
    <canvas ref={canvasRef} className="absolute inset-0 block"/>
    {!world?<div className="absolute inset-0 flex items-center justify-center bg-[#182018] text-sm text-slate-400">Track geometry unavailable.</div>:null}
    {chrome?<><div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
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
    </div></>:null}
    {["VSC","SAFETY_CAR","RED_FLAG"].includes(controlMode)?<div className={
      "pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded border px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.18em] shadow-lg "+
      (controlMode==="RED_FLAG"?"border-rose-200/40 bg-rose-700/90 text-white":"border-amber-200/40 bg-amber-500/90 text-black")
    }>{controlLabel}</div>:null}
  </div>;
}

function raceGap(ms,lapsBehind){
  if(finite(lapsBehind,0)>0)return `+${lapsBehind}L`;
  const value=finite(ms,null);
  return value==null||value<=0?"":`+${(value/1000).toFixed(3)}`;
}

function statusCell(row){
  if(row.retired)return {text:"DNF",cls:"w-[38px] text-[8.5px] font-black text-rose-300"};
  if(row.pit_state?.active)return {text:"PIT",cls:"w-[38px] text-[8.5px] font-black text-cyan-300"};
  const gain=finite(row.position_gain,0);
  if(gain>0)return {text:`▲${gain}`,cls:"w-[38px] text-[9px] text-emerald-300"};
  if(gain<0)return {text:`▼${-gain}`,cls:"w-[38px] text-[9px] text-rose-300"};
  return {text:"",cls:"w-[38px]"};
}

const RACE_TOWER_MODES=[
  {id:"interval",label:"Interval",cells:(row)=>[
    {text:row.position===1?"LEADER":raceGap(row.interval_ms,row.laps_behind),cls:row.position===1?"text-[8.5px] font-black text-slate-400":"text-slate-200"},
    statusCell(row),
  ]},
  {id:"leader",label:"Leader",cells:(row)=>[
    {text:row.position===1?`LAP ${finite(row.lap,1)}`:raceGap(row.gap_to_leader_ms,row.laps_behind),cls:row.position===1?"text-[8.5px] font-black text-slate-400":"text-slate-200"},
    statusCell(row),
  ]},
  {id:"best",label:"Best lap",cells:(row)=>[
    {text:formatLap(row.best_lap_ms),cls:row.fastest?"text-fuchsia-300":"text-slate-300"},
    {text:formatLap(row.last_lap_ms),cls:"w-[64px] text-slate-500"},
  ]},
  {id:"tyres",label:"Tyres",cells:(row)=>[
    {text:row.tyre?<span className="inline-flex items-center justify-end gap-1"><TyreDot tyre={row.tyre} size={13}/>{Math.round(finite(row.tyre?.age_laps,0))}L</span>:"—",cls:"text-slate-300"},
    {text:`${Math.round(finite(row.tyre?.condition,0))}% · ${finite(row.pit_count,0)}`,cls:"w-[64px] text-slate-500"},
  ]},
];

// Race view on the shared session HUD: the track fills the frame, with the
// timing tower, conditions, and a card per player car over it.
export default function RaceViewCanvas({
  view,trackId,year,drivers=[],teams=[],teamBrands=[],playerTeamId="",selectedDriverId="",onSelectDriver,
  playbackRunning=false,playbackSpeed=1,forecastMessage="",rendererSwitch=null,
}){
  const cars=useMemo(()=>Array.isArray(view?.classification)?view.classification:[],[view?.classification]);
  const sortedCars=useMemo(()=>cars.slice().sort((a,b)=>finite(a?.position,999)-finite(b?.position,999)),[cars]);
  const trackLengthM=Math.max(1,finite(view?.track_length_m,1));
  const [towerMode,setTowerMode]=useState("interval");
  const playerId=String(playerTeamId||"");
  // The HUD keeps its own selection (camera and tower). The weekend page
  // opens its own driver strip when one of the player's cars is selected
  // there; the HUD cards replace that strip, so the page selection is
  // cleared for player cars and kept for rivals.
  const [selectedId,setSelectedId]=useState(String(selectedDriverId||""));
  const isPlayerCar=(id)=>cars.some((car)=>String(car?.driver_id||"")===String(id||"")&&String(car?.team_id||"")===playerId);
  useEffect(()=>{
    if(selectedDriverId&&isPlayerCar(selectedDriverId))onSelectDriver?.("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[selectedDriverId]);
  const selectDriver=(id)=>{
    setSelectedId(String(id||""));
    if(!isPlayerCar(id))onSelectDriver?.(id);
  };
  const fastest=sortedCars.filter((car)=>finite(car?.best_lap_ms,0)>0).slice().sort((a,b)=>a.best_lap_ms-b.best_lap_ms)[0]||null;
  const towerRows=sortedCars.map((row)=>({
    ...row,
    key:String(row.driver_id||""),
    code:shortName(drivers,row.driver_id),
    color:teamVisualPalette(teamBrands,row.team_id,year,teamName(teams,row.team_id)).primary,
    mine:String(row.team_id||"")===playerId,
    muted:Boolean(row.retired),
    fastest:fastest&&row.driver_id===fastest.driver_id,
  }));
  const mine=sortedCars.filter((row)=>String(row.team_id||"")===playerId);
  const card=(row)=>{
    if(!row)return null;
    const index=sortedCars.indexOf(row);
    const teammate=mine.find((other)=>other!==row&&!other.retired)||null;
    return <RaceDriverCard row={row} behind={sortedCars[index+1]||null} teammate={teammate} drivers={drivers} view={view}/>;
  };
  const track=view?.track_state||{};
  const selected=sortedCars.find((row)=>String(row.driver_id||"")===selectedId)||null;
  const selectedIsRival=selected&&String(selected.team_id||"")!==playerId;
  const lap=finite(view?.current_lap,1);

  return <SessionHud
    className="h-[calc(100vh-145px)] min-h-[650px]"
    renderViewport={(hud)=><CanvasTrackViewport {...hud}
      view={view} cars={sortedCars} trackLengthM={trackLengthM} drivers={drivers} teams={teams} teamBrands={teamBrands}
      selectedDriverId={selectedId} onSelectDriver={selectDriver} year={year} trackId={trackId}
      playbackRunning={playbackRunning} playbackSpeed={playbackSpeed} playerTeamId={playerTeamId}/>}
    tower={<HudTower title="Race" subtitle={`LAP ${lap}/${view?.total_laps??"—"}`}
      modes={RACE_TOWER_MODES} mode={towerMode} onMode={setTowerMode} rows={towerRows}
      selectedKey={selectedId} onSelect={(row)=>selectDriver(row.key)}
      footer={String(view?.current_control||"GREEN").toUpperCase()!=="GREEN"
        ?<div className="border-t border-amber-300/30 bg-amber-400/15 px-2.5 py-1 text-[9px] font-black uppercase tracking-[0.12em] text-amber-200">{String(view.current_control).replaceAll("_"," ")}</div>
        :null}/>}
    conditions={<HudConditions title={String(view?.last_weather||"Conditions").replaceAll("_"," ")} items={[
      ["Air",Number.isFinite(Number(track.air_temp_c))?`${Number(track.air_temp_c).toFixed(0)}°C`:"—"],
      ["Track",Number.isFinite(Number(track.track_temp_c))?`${Number(track.track_temp_c).toFixed(0)}°C`:"—"],
      ["Rain",`${Math.round(clamp(track.rain_intensity,0,1)*100)}%`,finite(track.rain_intensity,0)>0.02?"text-sky-300":null],
      ["Wet",`${Math.round(clamp(track.track_wetness,0,1)*100)}%`],
    ]}>
      <div className="border-t border-white/10 px-2.5 py-1.5 text-[10px]">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">Fastest lap</span>
          <span className="font-mono text-fuchsia-200">{fastest?`${shortName(drivers,fastest.driver_id)} ${formatLap(fastest.best_lap_ms)}`:"—"}</span>
        </div>
        {forecastMessage?<div className="mt-1 text-[9px] leading-snug text-sky-200/80">{forecastMessage}</div>:null}
        {selectedIsRival?<div className="mt-1.5 border-t border-white/10 pt-1.5">
          <div className="font-bold text-slate-100">P{selected.position} {driverName(drivers,selected.driver_id)}</div>
          <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[9.5px] text-slate-400">
            {selected.tyre?<TyreDot tyre={selected.tyre} size={13}/>:null}
            <span>{Math.round(finite(selected.tyre?.condition,0))}% · {Math.round(finite(selected.tyre?.age_laps,0))}L</span>
            <span>· {finite(selected.pit_count,0)} stops</span>
            <span>· {String(selected.current_pace||"").toUpperCase()}</span>
          </div>
        </div>:null}
      </div>
    </HudConditions>}
    leftCard={card(mine[0])}
    rightCard={card(mine[1])}
    centre={<div className="pointer-events-auto flex items-center gap-1 rounded border border-white/10 bg-black/60 px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.12em] text-slate-300">
      <span>{playbackRunning?`${playbackSpeed}× live`:"paused"} · play and speed in the bar above</span>
      {rendererSwitch}
    </div>}
  />;
}
