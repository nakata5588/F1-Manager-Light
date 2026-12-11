import React,{Suspense,lazy,useEffect,useLayoutEffect,useMemo,useRef,useState}from "react";
import {pointAtTrackProgress,trackGeometryViewBox} from "../../domain/trackLayout.js";
import RaceCarVisual from "../race/RaceCarVisual.jsx";
import {historicalRaceCarLivery} from "../../domain/raceCarLiveries.js";
import {raceCarPresentationTransform,raceViewLateralUnitsPerMeter,raceViewPhysicalAsphaltWidthSvg} from "../../domain/raceCarPresentation.js";
import {pitLaneMixForPhase,pitLaneProgressForPhase} from "../../domain/racePitModel.js";
import {raceViewPitBoxProgress} from "../../race2/view/RaceViewPresentation.js";
import {TeamLogo} from "../entity/EntityVisuals.jsx";
import {useGame} from "../../state/GameStore.js";

const FOLLOW_ZOOM=9;
const MIN_FOLLOW_ZOOM=2.5;
const MAX_FOLLOW_ZOOM=16;
const CAR_VISUAL_SCALE=0.90;
// Below this effective camera zoom the physically-scaled car sprites are only
// a few pixels long, so the overview draws readable driver markers instead.
const OVERVIEW_MARKER_ZOOM=4.5;
// Fallback extrapolation horizon before the snapshot cadence is known.
const DEFAULT_MAX_EXTRAPOLATION_S=.5;

const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number(value)||0));
const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const wrap=(value,length)=>{
  const safe=Math.max(1,finite(length,1));
  return ((finite(value,0)%safe)+safe)%safe;
};

function driverId(row){return String(row?.driver_id??row?.id??"");}
function teamId(row){return String(row?.team_id??row?.id??"");}
function carKey(row){return String(row?.car_id||row?.driver_id||"");}

function driverName(drivers,id){
  const driver=(drivers||[]).find((row)=>driverId(row)===String(id??""));
  return driver?.display_name||driver?.name||`${driver?.first_name??""} ${driver?.last_name??""}`.trim()||String(id||"—");
}

function shortName(drivers,id){
  const name=driverName(drivers,id);
  const parts=String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.at(-1)||name||"?").slice(0,3).toUpperCase();
}

function driverNumber(drivers,id){
  const row=(drivers||[]).find((driver)=>driverId(driver)===String(id??""));
  return row?.race_number??row?.driver_number??row?.number??null;
}

function teamName(teams,id){
  const row=(teams||[]).find((team)=>teamId(team)===String(id??""));
  return row?.team_name||row?.name||String(id||"—");
}

function hashColor(value){
  const palette=["#ef4444","#3b82f6","#22c55e","#f59e0b","#a855f7","#06b6d4","#f97316","#ec4899","#84cc16","#8b5cf6"];
  let hash=0;
  for(const char of String(value||""))hash=(hash*31+char.charCodeAt(0))>>>0;
  return palette[hash%palette.length];
}

function teamVisualPalette(teamBrands,teamIdValue,year,name=""){
  const id=String(teamIdValue||"");
  const rows=(teamBrands||[]).filter((row)=>String(row?.team_id??row?.id??"")===id);
  const target=Number(year);
  const brand=rows.find((row)=>Number(row?.year)===target)
    ||rows.filter((row)=>Number(row?.year)<=target).sort((a,b)=>Number(b.year)-Number(a.year))[0]
    ||rows[0]
    ||{};
  const historical=historicalRaceCarLivery({
    year,
    teamId:id,
    teamName:name||brand?.team_name||brand?.team_official_name,
  });
  return {
    primary:historical?.primary||brand?.primary_color||brand?.primary||brand?.color||hashColor(id),
    secondary:historical?.secondary||brand?.secondary_color||"#e2e8f0",
    accent:historical?.accent||brand?.accent_color||brand?.secondary_color||"#cbd5e1",
    sponsor:historical?.sponsor||brand?.short_name||null,
    pattern:historical?.pattern||null,
    model:historical?.model||null,
  };
}

function formatGap(ms,{leader=false,lapsBehind=0}={}){
  if(leader)return "LEAD";
  const laps=Number(lapsBehind);
  if(Number.isFinite(laps)&&laps>0)return `+${laps} LAP${laps===1?"":"S"}`;
  if(ms==null||ms==="")return "—";
  const n=Number(ms);
  return Number.isFinite(n)&&n>=0?`+${(n/1000).toFixed(n>=10000?1:3)}`:"—";
}

function formatLapTime(ms){
  const n=Number(ms);
  if(!Number.isFinite(n)||n<=0)return "—";
  const minutes=Math.floor(n/60000);
  const seconds=(n-minutes*60000)/1000;
  return `${minutes}:${seconds.toFixed(3).padStart(6,"0")}`;
}

function battleActive(context){
  return ["side_by_side","yielding"].includes(String(context?.state||""));
}

function tyreVisual(compound){
  const key=String(compound||"").toLowerCase();
  if(key.includes("inter"))return {label:"I",ring:"#39ff14"};
  if(key.includes("wet"))return {label:"W",ring:"#18a8ff"};
  if(key.includes("soft")||key.includes("option"))return {label:"S",ring:"#ff3030"};
  if(key.includes("medium"))return {label:"M",ring:"#ffd800"};
  if(key.includes("hard")||key.includes("prime"))return {label:"H",ring:"#f5f7fa"};
  return {label:"T",ring:"#94a3b8"};
}

function TyreBadge({tyre}){
  const visual=tyreVisual(tyre?.compound);
  return <span
    title={tyre?.compound||"Tyre"}
    className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#05070b]"
    style={{border:`2px solid ${visual.ring}`}}
  >
    <span className="text-[6px] font-black" style={{color:visual.ring}}>{visual.label}</span>
  </span>;
}

function positionDelta(value){
  const n=Number(value)||0;
  if(n>0)return {label:`↑${n}`,tone:"text-emerald-300"};
  if(n<0)return {label:`↓${Math.abs(n)}`,tone:"text-rose-300"};
  return {label:"",tone:"text-slate-600"};
}

function renderAnchor(anchor,now){
  if(!anchor)return null;
  const elapsedReal=Math.max(0,(now-anchor.realAtMs)/1000);
  // Dead-reckon forward only up to roughly one expected snapshot interval.
  // Unbounded extrapolation made cars run ahead whenever a snapshot arrived
  // late and then visibly snap back once the authoritative position landed.
  const motionReal=Math.min(
    elapsedReal,
    Math.max(.05,finite(anchor.maxExtrapolationS,DEFAULT_MAX_EXTRAPOLATION_S))
  );
  const canonicalElapsed=motionReal*anchor.playbackSpeed*(anchor.playbackRunning?1:0);
  const absoluteDecay=Math.exp(-elapsedReal/Math.max(.12,anchor.absoluteCorrectionTauS));
  const lateralDecay=Math.exp(-elapsedReal/Math.max(.08,anchor.lateralCorrectionTauS));
  return {
    absoluteDistanceM:
      anchor.absoluteDistanceM+
      anchor.speedMs*canonicalElapsed+
      anchor.absoluteCorrectionM*absoluteDecay,
    lateralOffsetM:
      anchor.lateralOffsetM+
      anchor.lateralCorrectionM*lateralDecay,
  };
}

// Keeps one motion anchor per car, refreshed whenever a new canonical snapshot
// arrives. Rendering between snapshots happens imperatively (see
// drawRaceFrame) so React only re-renders on snapshot changes, not 60×/s.
function useCarAnchors(view,{playbackRunning=false,playbackSpeed=1}={}){
  const rows=Array.isArray(view?.classification)?view.classification:[];
  const trackLengthM=Math.max(1,finite(view?.track_length_m,1));
  const anchorsRef=useRef(new Map());
  const displayRef=useRef(new Map());
  const cadenceRef=useRef({lastRows:null,lastRealMs:null,emaMs:null,speed:null});

  useLayoutEffect(()=>{
    const now=performance.now();
    const cadence=cadenceRef.current;
    const speed=Math.max(.05,finite(playbackSpeed,1));
    if(cadence.speed!==speed||!playbackRunning){
      cadence.emaMs=null;
      cadence.lastRealMs=null;
    }
    cadence.speed=speed;
    if(rows!==cadence.lastRows&&playbackRunning){
      if(cadence.lastRealMs!=null){
        const interval=now-cadence.lastRealMs;
        if(interval>4&&interval<3000){
          cadence.emaMs=cadence.emaMs==null?interval:cadence.emaMs*.7+interval*.3;
        }
      }
      cadence.lastRealMs=now;
    }
    cadence.lastRows=rows;
    const maxExtrapolationS=cadence.emaMs==null
      ?DEFAULT_MAX_EXTRAPOLATION_S
      :clamp(cadence.emaMs*1.35/1000,.12,1.2);

    const previous=anchorsRef.current;
    const next=new Map();

    for(const row of rows){
      const id=carKey(row);
      if(!id)continue;
      const previousAnchor=previous.get(id);
      const previousRendered=displayRef.current.get(id)||
        (previousAnchor?renderAnchor(previousAnchor,now):null);
      const canonicalAbsolute=finite(row?.absolute_distance_m,0);
      const canonicalLateral=finite(row?.lateral_offset_m,0);
      const correctionAbsolute=previousRendered
        ?previousRendered.absoluteDistanceM-canonicalAbsolute
        :0;
      const correctionLateral=previousRendered
        ?previousRendered.lateralOffsetM-canonicalLateral
        :0;
      const reset=Math.abs(correctionAbsolute)>trackLengthM*.2;

      next.set(id,{
        row,
        absoluteDistanceM:canonicalAbsolute,
        lateralOffsetM:canonicalLateral,
        speedMs:Math.max(0,finite(row?.speed_ms,finite(row?.speed_kmh,0)/3.6)),
        realAtMs:now,
        playbackRunning:Boolean(playbackRunning),
        playbackSpeed:speed,
        maxExtrapolationS,
        // Longitudinal correction stays deliberately slower at x16 to avoid
        // snapshot jumps. Lateral battle intent must remain readable instead
        // of being averaged away by the same high-speed smoothing constant.
        absoluteCorrectionTauS:speed>=16?.42:speed>=8?.20:.32,
        lateralCorrectionTauS:speed>=16?.14:speed>=8?.16:.20,
        absoluteCorrectionM:reset?0:correctionAbsolute,
        lateralCorrectionM:reset?0:correctionLateral,
      });
    }
    anchorsRef.current=next;
  },[playbackRunning,playbackSpeed,trackLengthM,rows]);

  return {anchorsRef,displayRef};
}

function pointAtOpenPolylineProgress(points,progress){
  const valid=(Array.isArray(points)?points:[]).filter((point)=>Array.isArray(point)&&Number.isFinite(Number(point[0]))&&Number.isFinite(Number(point[1])));
  if(valid.length<2)return null;
  const lengths=[];
  let total=0;
  for(let index=0;index<valid.length-1;index+=1){
    const a=valid[index],b=valid[index+1];
    const length=Math.hypot(Number(b[0])-Number(a[0]),Number(b[1])-Number(a[1]));
    lengths.push({a,b,start:total,length});
    total+=length;
  }
  if(total<=0)return {x:Number(valid[0][0]),y:Number(valid[0][1]),heading:0};
  const target=clamp(progress,0,1)*total;
  let segment=lengths.at(-1);
  for(const candidate of lengths){
    if(target<=candidate.start+candidate.length){segment=candidate;break;}
  }
  const local=segment.length>0?clamp((target-segment.start)/segment.length,0,1):0;
  const ax=Number(segment.a[0]),ay=Number(segment.a[1]);
  const bx=Number(segment.b[0]),by=Number(segment.b[1]);
  return {
    x:ax+(bx-ax)*local,
    y:ay+(by-ay)*local,
    heading:Math.atan2(by-ay,bx-ax)*180/Math.PI,
  };
}

function sampleCarPose(geometry,progress,lateralOffsetM,unitsPerMeter,trackLengthM){
  const center=pointAtTrackProgress(geometry,progress);
  const tangentDistanceM=18;
  const delta=tangentDistanceM/Math.max(1,trackLengthM);
  const before=pointAtTrackProgress(geometry,progress-delta);
  const after=pointAtTrackProgress(geometry,progress+delta);
  if(!center||!before||!after)return null;
  const dx=after.x-before.x;
  const dy=after.y-before.y;
  const length=Math.hypot(dx,dy)||1;
  const lateral=finite(lateralOffsetM,0)*unitsPerMeter;
  return {
    x:center.x+(-dy/length)*lateral,
    y:center.y+(dx/length)*lateral,
    heading:Math.atan2(dy,dx)*180/Math.PI,
  };
}

function viewBoxAround(base,center,zoom){
  const [x,y,width,height]=base;
  const z=Math.max(1,finite(zoom,1));
  const nextWidth=width/z;
  const nextHeight=height/z;
  const cx=clamp(center?.x??x+width/2,x+nextWidth/2,x+width-nextWidth/2);
  const cy=clamp(center?.y??y+height/2,y+nextHeight/2,y+height-nextHeight/2);
  return [cx-nextWidth/2,cy-nextHeight/2,nextWidth,nextHeight];
}

// Full on-screen pose for one car: track position plus the pit-lane blend.
function computeCarPose(row,rendered,scene){
  const {geometry,trackLengthM,unitsPerMeter,pitLanePoints,pitAvailable,teamIds}=scene;
  const progress=wrap(rendered.absoluteDistanceM,trackLengthM)/trackLengthM;
  const trackPose=sampleCarPose(geometry,progress,rendered.lateralOffsetM,unitsPerMeter,trackLengthM);
  if(!trackPose)return null;
  const pitActive=Boolean(row?.pit_state?.active)&&pitAvailable&&pitLanePoints.length>1;
  if(!pitActive)return {...trackPose,progress};
  const boxProgress=raceViewPitBoxProgress(teamIds,row?.team_id);
  const laneProgress=pitLaneProgressForPhase(row.pit_state,{boxProgress});
  const mix=pitLaneMixForPhase(row.pit_state);
  const pitPose=laneProgress==null?null:pointAtOpenPolylineProgress(pitLanePoints,laneProgress);
  if(!pitPose)return {...trackPose,progress};
  const headingA=trackPose.heading*Math.PI/180;
  const headingB=pitPose.heading*Math.PI/180;
  const vx=(1-mix)*Math.cos(headingA)+mix*Math.cos(headingB);
  const vy=(1-mix)*Math.sin(headingA)+mix*Math.sin(headingB);
  return {
    x:trackPose.x+(pitPose.x-trackPose.x)*mix,
    y:trackPose.y+(pitPose.y-trackPose.y)*mix,
    heading:Math.atan2(vy,vx)*180/Math.PI,
    progress,
  };
}

// Imperative per-frame update: moves car nodes and the follow camera without
// going through React. Called from requestAnimationFrame and after commits.
function drawRaceFrame(now,{scene,anchorsRef,displayRef,nodesRef,svgRef,followBoxRef}){
  if(!scene?.geometry)return;
  const nextDisplay=new Map();
  let selectedPose=null;
  let selectedRow=null;
  for(const [id,anchor] of anchorsRef.current.entries()){
    const rendered=renderAnchor(anchor,now);
    if(!rendered)continue;
    // Cars never reverse on track: if a late snapshot lands slightly behind
    // what is already on screen, hold position and let the car catch up
    // instead of visibly sliding backwards. Large gaps still reset.
    const last=displayRef.current.get(id);
    const lag=last?last.absoluteDistanceM-rendered.absoluteDistanceM:0;
    if(lag>0&&lag<scene.trackLengthM*.05){
      rendered.absoluteDistanceM=last.absoluteDistanceM;
    }
    nextDisplay.set(id,rendered);
    const node=nodesRef.current.get(id);
    const isSelected=Boolean(scene.selectedDriverId)&&String(anchor.row?.driver_id??"")===scene.selectedDriverId;
    if(!node?.pos&&!isSelected)continue;
    const pose=computeCarPose(anchor.row,rendered,scene);
    if(!pose)continue;
    if(node?.pos)node.pos.setAttribute("transform",`translate(${pose.x.toFixed(3)} ${pose.y.toFixed(3)})`);
    if(node?.rot)node.rot.setAttribute("transform",`rotate(${pose.heading.toFixed(2)})`);
    if(isSelected){selectedPose=pose;selectedRow=anchor.row;}
  }
  displayRef.current=nextDisplay;

  if(scene.cameraMode==="follow"&&selectedPose&&svgRef.current){
    const lookAheadM=clamp(finite(selectedRow?.speed_kmh,0)*.18,28,92);
    const ahead=sampleCarPose(
      scene.geometry,
      wrap(selectedPose.progress+lookAheadM/scene.trackLengthM,1),
      displayRef.current.get(carKey(selectedRow))?.lateralOffsetM??0,
      scene.unitsPerMeter,
      scene.trackLengthM
    );
    const target=ahead
      ?{
        x:selectedPose.x+(ahead.x-selectedPose.x)*.34,
        y:selectedPose.y+(ahead.y-selectedPose.y)*.34,
      }
      :selectedPose;
    const box=viewBoxAround(scene.baseViewBox,target,scene.zoom);
    followBoxRef.current=box;
    svgRef.current.setAttribute("viewBox",box.join(" "));
  }
}

const ControlTower=React.memo(function ControlTower({
  cars,playerTeamId,selectedDriverId,onSelectDriver,drivers,teams,currentLap,totalLaps,
}){
  return <aside className="hidden h-full min-h-0 overflow-hidden border-r border-white/10 bg-[#070b10] lg:flex lg:flex-col">
    <div className="shrink-0 border-b border-white/10 bg-black/45 px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[11px] font-black uppercase italic tracking-[0.14em] text-slate-100">Race</div>
        <div className="font-mono text-[10px] font-bold text-slate-200">LAP {currentLap}/{totalLaps??"—"}</div>
      </div>
      <div className="mt-1 grid grid-cols-[23px_18px_24px_minmax(0,1fr)_62px_24px] items-center gap-1 text-[7px] font-black uppercase tracking-[0.10em] text-slate-600">
        <span className="text-right">P</span><span></span><span></span><span>Drv</span><span className="text-right">Gap</span><span></span>
      </div>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto">
      {(cars||[]).map((car,index)=>{
        const mine=String(car.team_id)===String(playerTeamId||"");
        const active=String(car.driver_id)===String(selectedDriverId||"");
        const delta=positionDelta(car.position_change_last_lap);
        const pitActive=Boolean(car?.pit_state?.active);
        const battleNow=battleActive(car?.battle_context);
        const status=car.retired?"DNF":pitActive?"PIT":formatGap(car.gap_to_leader_ms,{leader:index===0,lapsBehind:car.laps_behind});
        return <button
          type="button"
          key={String(car.car_id||car.driver_id)}
          title={`${driverName(drivers,car.driver_id)} · ${teamName(teams,car.team_id)}`}
          onClick={()=>onSelectDriver?.(String(car.driver_id||""))}
          className={"grid min-h-[27px] w-full grid-cols-[23px_18px_24px_minmax(0,1fr)_62px_24px] items-center gap-1 border-b border-white/[0.05] px-2 py-1 text-left transition "+(
            active?"bg-cyan-300/[0.14]":mine?"bg-cyan-400/[0.045] hover:bg-white/[0.055]":battleNow?"border-l-2 border-l-amber-400/70 bg-amber-400/[0.035]":"hover:bg-white/[0.045]"
          )}
        >
          <span className={"text-right text-[11px] font-black "+(car.retired?"text-slate-500":"text-slate-100")}>{finite(car.position,index+1)}</span>
          <span className={"text-center text-[7px] font-black "+delta.tone}>{delta.label}</span>
          <span className="flex justify-center"><TeamLogo teamId={String(car.team_id||"")} name={teamName(teams,car.team_id)} size="h-4 w-4" className="shrink-0 p-0"/></span>
          <span className={"truncate text-[11px] font-black uppercase tracking-[0.055em] "+(car.retired?"text-slate-500":"text-slate-100")}>{shortName(drivers,car.driver_id)}</span>
          <span className={"text-right font-mono text-[10px] "+(car.retired?"font-bold text-rose-300":pitActive?"font-bold text-sky-300":index===0?"font-black text-emerald-300":"text-slate-300")}>{status}</span>
          <span className="flex justify-center"><TyreBadge tyre={car.tyre}/></span>
        </button>;
      })}
    </div>
  </aside>;
});

// Segmented choice used by the race orders panel.
function OrderChoice({label,value,options,onChange,disabled}){
  return <div className="mb-2">
    <div className="mb-1 text-[8px] font-black uppercase tracking-[0.12em] text-slate-500">{label}</div>
    <div className="grid overflow-hidden rounded border border-white/10" style={{gridTemplateColumns:`repeat(${options.length},minmax(0,1fr))`}}>
      {options.map(([id,text])=><button key={id} type="button" disabled={disabled}
        onClick={()=>id!==value&&onChange(id)}
        className={"px-1 py-1 text-[9px] font-black disabled:opacity-40 "+(id===value?"bg-amber-300 text-black":"bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]")}>{text}</button>)}
    </div>
  </div>;
}

/**
 * Orders for one of the player's cars: pace, engine mode, battle mode,
 * team orders and the pit call (which can be withdrawn until pit entry).
 * Orders go through the canonical race command queue.
 */
function RaceOrdersPanel({selected,cars,drivers,view}){
  const setCommand=useGame((s)=>s.setRaceWeekendLiveCommand);
  const cancelCommand=useGame((s)=>s.cancelRaceWeekendLiveCommand);
  const [busy,setBusy]=useState(false);
  const did=String(selected?.driver_id||"");
  const tid=String(selected?.team_id||"");
  const teammate=(cars||[]).find((car)=>String(car?.team_id||"")===tid&&String(car?.driver_id||"")!==did&&!car?.retired)||null;
  const running=String(view?.status||"running")==="running"&&!selected?.retired;
  const send=async(command)=>{
    if(busy)return;
    setBusy(true);
    try{await setCommand?.({driverId:did,...command});}finally{setBusy(false);}
  };
  const withdraw=async()=>{
    if(busy)return;
    setBusy(true);
    try{await cancelCommand?.({driverId:did,type:"pit"});}finally{setBusy(false);}
  };
  const disabled=busy||!running;
  const pitCall=selected?.pit_call||null;
  const fuelKg=Number(selected?.fuel_kg);
  const lapsLeft=Math.max(0,finite(view?.total_laps,0)-finite(selected?.lap,1)+1);
  return <div className="mt-3 border-t border-white/10 pt-2.5">
    <div className="mb-2 text-[10px] font-black uppercase tracking-[0.14em] text-amber-200">Race orders</div>
    <OrderChoice label="Pace" value={String(selected?.current_pace||"balanced")} disabled={disabled}
      options={[["conserve","Conserve"],["balanced","Balanced"],["attack","Attack"]]}
      onChange={(paceMode)=>send({type:"pace",paceMode})}/>
    <OrderChoice label="Engine" value={String(selected?.engine_mode||"normal")} disabled={disabled}
      options={[["save","Save"],["normal","Normal"],["push","Push"]]}
      onChange={(engineMode)=>send({type:"engine",engineMode})}/>
    <OrderChoice label="Wheel-to-wheel" value={String(selected?.battle_mode||"normal")} disabled={disabled}
      options={[["defend","Defend"],["normal","Normal"],["attack","Attack"]]}
      onChange={(battleMode)=>send({type:"overtake",battleMode})}/>
    {teammate?<OrderChoice label="Team" value={selected?.hold_position?"hold":"release"} disabled={disabled}
      options={[["release","Free to race"],["hold","Hold positions"]]}
      onChange={(teamOrder)=>send({type:"team_order",teamOrder})}/>:null}
    <div className="mt-1 text-[9px] leading-relaxed text-slate-500">
      Attack and push cost tyres, fuel and engine heat; push also raises the risk of an engine failure.
      {Number.isFinite(fuelKg)&&lapsLeft>0?` ${fuelKg.toFixed(1)} kg of fuel for ${lapsLeft} laps.`:""}
    </div>
    {pitCall?<div className="mt-2 flex items-center justify-between gap-2 rounded border border-cyan-300/25 bg-cyan-400/[0.06] px-2 py-1.5">
      <span className="text-[9px] font-bold text-cyan-100">Boxing{Number.isFinite(Number(pitCall.lap))?` lap ${pitCall.lap}`:""}</span>
      <button type="button" disabled={disabled} onClick={withdraw}
        className="rounded bg-white/10 px-2 py-0.5 text-[9px] font-black text-slate-100 hover:bg-white/20 disabled:opacity-40">Stay out</button>
    </div>:null}
  </div>;
}

const InfoRail=React.memo(function InfoRail({view,cars,drivers,selectedDriverId,forecastMessage=""}){
  const playerTeamId=useGame((s)=>String(s.gameState?.team?.team_id??s.gameState?.team?.id??""));
  const selectedIndex=(cars||[]).findIndex((car)=>String(car?.driver_id||"")===String(selectedDriverId||""));
  const selected=selectedIndex>=0?cars[selectedIndex]:null;
  const behind=selectedIndex>=0?cars[selectedIndex+1]||null:null;
  const fastest=(cars||[]).filter((car)=>Number(car?.best_lap_ms)>0).slice().sort((a,b)=>Number(a.best_lap_ms)-Number(b.best_lap_ms))[0]||null;
  const track=view?.track_state||{};
  const pendingCommand=(view?.pending_commands||[])
    .find((command)=>String(command?.driverId??command?.driver_id??"")===String(selectedDriverId||""));
  const teamOrder=selected?.team_order?.active?selected.team_order:null;
  const metric=(label,value)=><div className="flex items-center justify-between gap-2 border-b border-white/[0.05] py-1.5 last:border-b-0"><span className="text-[9px] uppercase tracking-[0.08em] text-slate-500">{label}</span><strong className="text-right text-[10px] font-semibold text-slate-200">{value}</strong></div>;

  return <aside className="hidden h-full min-h-0 overflow-y-auto border-l border-white/10 bg-[#070b10] lg:flex lg:flex-col">
    <div className="border-b border-white/10 bg-black/35 px-3 py-2.5">
      <div className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-200">Race conditions</div>
      <div className="mt-1 text-[9px] text-slate-500">{String(view?.last_weather||"—").replaceAll("_"," ")}</div>
    </div>
    <div className="px-3 py-2">
      {metric("Rain",`${Math.round(clamp(track?.rain_intensity,0,1)*100)}%`)}
      {metric("Wet",`${Math.round(clamp(track?.track_wetness,0,1)*100)}%`)}
      {metric("Track",Number.isFinite(Number(track?.track_temp_c))?`${Number(track.track_temp_c).toFixed(1)}°C`:"—")}
      {metric("Air",Number.isFinite(Number(track?.air_temp_c))?`${Number(track.air_temp_c).toFixed(1)}°C`:"—")}
    </div>
    {forecastMessage?<div className="border-t border-white/10 bg-sky-500/[0.04] px-3 py-2">
      <div className="text-[8px] font-black uppercase tracking-[0.12em] text-sky-300/70">Team forecast</div>
      <div className="mt-1 text-[9px] leading-relaxed text-sky-100/80">{forecastMessage}</div>
    </div>:null}
    <div className="border-y border-white/10 bg-black/25 px-3 py-2">
      <div className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-500">Fastest lap</div>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        <strong className="truncate text-[11px] text-fuchsia-200">{fastest?shortName(drivers,fastest.driver_id):"—"}</strong>
        <span className="font-mono text-[10px] text-slate-300">{formatLapTime(fastest?.best_lap_ms)}</span>
      </div>
    </div>
    <div className="min-h-0 flex-1 px-3 py-2.5">
      <div className="mb-2 text-[10px] font-black uppercase tracking-[0.14em] text-slate-200">Selected driver</div>
      {selected?<>
        <div className="mb-2 flex items-start justify-between gap-2">
          <div><div className="text-[12px] font-black text-white">{shortName(drivers,selected.driver_id)} · P{selected.position}</div><div className="text-[9px] text-slate-500">{driverName(drivers,selected.driver_id)}</div></div>
          <span className="rounded bg-white/[0.05] px-2 py-1 text-[9px] font-mono text-slate-200">{Math.round(finite(selected.speed_kmh,0))} km/h</span>
        </div>
        {metric("Ahead",selected.position===1?"LEAD":formatGap(selected.gap_to_previous_ms))}
        {metric("Behind",behind?formatGap(behind.gap_to_previous_ms):"—")}
        {metric("Tyre",`${selected?.tyre?.compound||"—"} · ${Number.isFinite(Number(selected?.tyre?.condition))?Math.round(Number(selected.tyre.condition))+"%":"—"}`)}
        {metric("Fuel",Number.isFinite(Number(selected?.fuel_kg))?`${Number(selected.fuel_kg).toFixed(1)} kg`:"—")}
        {metric("Pace",String(selected?.current_pace||"—").toUpperCase())}
        {selected?.pit_state?.active?metric("Pit",String(selected.pit_state.phase||"active").replaceAll("_"," ").toUpperCase()):null}
        {teamOrder?metric("Team order",String(teamOrder.order||"yield").toUpperCase()):null}
        {pendingCommand?metric("Pending",String(pendingCommand.type||"command").toUpperCase()):null}
        {selected?.retired?metric("DNF",String(selected.retirement_reason||"retired").replaceAll("_"," ").toUpperCase()):null}
        {playerTeamId&&String(selected?.team_id||"")===playerTeamId&&!selected?.retired
          ?<RaceOrdersPanel selected={selected} cars={cars} drivers={drivers} view={view}/>
          :null}
      </>:<div className="text-[10px] leading-relaxed text-slate-500">Select a driver from the timing tower or track to show live KPIs.</div>}
    </div>
  </aside>;
});

function StartingGrid({cars,geometry,trackLengthM,unitsPerMeter}){
  const slotLength=Math.max(2.8,5*unitsPerMeter);
  const slotWidth=Math.max(1.2,2.2*unitsPerMeter);
  return <g pointerEvents="none" opacity=".52">
    {(cars||[]).filter((car)=>Number.isFinite(Number(car?.grid_start_offset_m))&&Number.isFinite(Number(car?.grid_lane_offset_m))).map((car)=>{
      const progress=wrap(Number(car.grid_start_offset_m),trackLengthM)/trackLengthM;
      const pose=sampleCarPose(geometry,progress,Number(car.grid_lane_offset_m),unitsPerMeter,trackLengthM);
      if(!pose)return null;
      return <g key={`grid_${car.car_id||car.driver_id}`} transform={`translate(${pose.x} ${pose.y}) rotate(${pose.heading})`}>
        <rect
          x={-slotLength/2}
          y={-slotWidth/2}
          width={slotLength}
          height={slotWidth}
          fill="none"
          stroke="#f8fafc"
          strokeWidth={Math.max(.22,unitsPerMeter*.28)}
        />
      </g>;
    })}
  </g>;
}

function DriverMarker({radius,color,code,active,mine,retired,showLabel}){
  const r=Math.max(.01,radius);
  const ring=active?"#ffffff":mine?"#67e8f9":"#05070b";
  return <g>
    <circle r={r*1.7} fill="#05070b" opacity=".35"/>
    <circle r={r} fill={retired?"#64748b":color} stroke={ring} strokeWidth={r*(active||mine?.42:.26)}/>
    {showLabel?<text
      x={r*1.75}
      y={r*.48}
      fontSize={r*1.45}
      fontWeight="900"
      letterSpacing={r*.06}
      fill={retired?"#94a3b8":active?"#ffffff":mine?"#cffafe":"#f1f5f9"}
      stroke="#05070b"
      strokeWidth={r*.34}
      paintOrder="stroke"
    >{code}</text>:null}
  </g>;
}

function UndercutTrackViewport({
  view,cars,trackLengthM,drivers,teams,teamBrands,selectedDriverId,onSelectDriver,year,playbackRunning,playbackSpeed,playerTeamId,
}){
  const teamIds=useMemo(()=>{
    const unique=[];
    for(const car of cars||[]){
      const id=String(car?.team_id||"");
      if(id&&!unique.includes(id))unique.push(id);
    }
    return unique.sort((a,b)=>a.localeCompare(b));
  },[cars]);
  const geometry=useMemo(()=>{
    const points=Array.isArray(view?.track_geometry?.points)?view.track_geometry.points:[];
    return points.length>=3?{
      points,
      total_length:Math.max(0,finite(view?.track_geometry?.total_length,0)),
    }:null;
  },[view?.track_geometry]);
  const baseViewBox=useMemo(
    ()=>geometry?trackGeometryViewBox(geometry,{paddingRatio:.05,minPadding:18}):[0,0,1000,600],
    [geometry]
  );
  const {anchorsRef,displayRef}=useCarAnchors(view,{playbackRunning,playbackSpeed});
  const viewportRef=useRef(null);
  const svgRef=useRef(null);
  const nodesRef=useRef(new Map());
  const followBoxRef=useRef(null);
  const sceneRef=useRef(null);
  const [cameraMode,setCameraMode]=useState(selectedDriverId?"follow":"fit");
  const [zoom,setZoom]=useState(FOLLOW_ZOOM);
  const selected=(cars||[]).find((car)=>String(car?.driver_id||"")===String(selectedDriverId||""))||null;
  const physicalWidthM=Math.max(7,finite(view?.track_width?.physicalWidthM,12.5));
  // Keep road width, car size and longitudinal gaps in the same world scale.
  // Camera zoom provides readability; the road stroke no longer inflates the
  // physical world independently from the canonical lap distance.
  const asphaltWidthSvg=raceViewPhysicalAsphaltWidthSvg({
    trackWidthM:physicalWidthM,
    trackLengthM,
    visualTrackLengthSvg:geometry?.total_length,
  });
  const unitsPerMeter=raceViewLateralUnitsPerMeter({
    trackWidthM:physicalWidthM,
    asphaltWidthSvg,
  });
  const pitLanePoints=Array.isArray(view?.pit_lane?.points)?view.pit_lane.points:[];
  const followActive=cameraMode==="follow"&&Boolean(selected);
  const staticBox=cameraMode==="free"
    ?viewBoxAround(baseViewBox,{
      x:baseViewBox[0]+baseViewBox[2]/2,
      y:baseViewBox[1]+baseViewBox[3]/2,
    },zoom)
    :baseViewBox;
  // In follow mode the animation loop owns the viewBox; React just renders the
  // most recent frame's box so a re-render never yanks the camera back.
  const cameraBox=followActive&&followBoxRef.current?followBoxRef.current:staticBox;
  const effectiveZoom=cameraMode==="fit"||(cameraMode==="follow"&&!selected)?1:zoom;
  const markerMode=effectiveZoom<OVERVIEW_MARKER_ZOOM;
  const markerRadius=(baseViewBox[2]/Math.max(1,effectiveZoom))*.0085;

  sceneRef.current={
    geometry,
    trackLengthM,
    unitsPerMeter,
    pitLanePoints,
    pitAvailable:Boolean(view?.pit_lane?.available),
    teamIds,
    baseViewBox,
    zoom,
    cameraMode:followActive?"follow":cameraMode,
    selectedDriverId:String(selectedDriverId||""),
  };

  const carStatics=useMemo(()=>{
    const map=new Map();
    for(const car of cars||[]){
      const id=carKey(car);
      if(!id||map.has(id))continue;
      const teamLabel=teamName(teams,car.team_id);
      const palette=teamVisualPalette(teamBrands,car.team_id,year,teamLabel);
      const calibrated=raceCarPresentationTransform({
        year,
        model:palette.model,
        trackWidthM:physicalWidthM,
        asphaltWidthSvg,
        trackLengthM,
        visualTrackLengthSvg:geometry?.total_length,
      });
      map.set(id,{
        palette,
        calibrated,
        code:shortName(drivers,car.driver_id),
        number:driverNumber(drivers,car.driver_id),
      });
    }
    return map;
  },[cars,teams,teamBrands,year,drivers,physicalWidthM,asphaltWidthSvg,trackLengthM,geometry?.total_length]);

  // Position freshly committed nodes before the browser paints them.
  useLayoutEffect(()=>{
    drawRaceFrame(performance.now(),{scene:sceneRef.current,anchorsRef,displayRef,nodesRef,svgRef,followBoxRef});
  });

  useEffect(()=>{
    let frame=null;
    let alive=true;
    const tick=(now)=>{
      if(!alive)return;
      drawRaceFrame(now,{scene:sceneRef.current,anchorsRef,displayRef,nodesRef,svgRef,followBoxRef});
      frame=window.requestAnimationFrame(tick);
    };
    frame=window.requestAnimationFrame(tick);
    return ()=>{
      alive=false;
      if(frame!=null)window.cancelAnimationFrame(frame);
    };
  },[anchorsRef,displayRef]);

  const registerNode=(id,part)=>(node)=>{
    const map=nodesRef.current;
    const entry=map.get(id)||{};
    if(node)entry[part]=node;
    else delete entry[part];
    if(entry.pos||entry.rot)map.set(id,entry);
    else map.delete(id);
  };

  const points=geometry?.points||[];
  const polyline=points.length?[...points,points[0]].map((point)=>point.join(",")).join(" "):"";
  const pitPolyline=pitLanePoints.map((point)=>point.join(",")).join(" ");
  const trackState=view?.track_state||{};
  const wetness=clamp(trackState?.track_wetness,0,1);
  const rain=clamp(trackState?.rain_intensity,0,1);

  const selectAndFollow=(driverIdValue)=>{
    onSelectDriver?.(String(driverIdValue||""));
    setCameraMode("follow");
  };
  const changeZoom=(factor)=>{
    setZoom((value)=>clamp(
      value*Math.max(.5,Math.min(2,finite(factor,1))),
      MIN_FOLLOW_ZOOM,
      MAX_FOLLOW_ZOOM
    ));
  };
  const controlMode=String(view?.current_control||"GREEN").toUpperCase();
  const localYellowSectors=controlMode==="LOCAL_YELLOW"
    ?(view?.race_control_state?.restrictedSectors||[])
      .map((value)=>Math.round(finite(value,0)))
      .filter((value)=>value>=1&&value<=3)
    :[];
  const controlLabel=controlMode==="LOCAL_YELLOW"&&localYellowSectors.length
    ?`LOCAL YELLOW · S${localYellowSectors.join("/")}`
    :controlMode.replaceAll("_"," ");
  const hasSelected=Boolean(selected);
  useEffect(()=>{
    const node=viewportRef.current;
    if(!node)return undefined;
    const onWheel=(event)=>{
      event.preventDefault();
      event.stopPropagation();
      const delta=finite(event.deltaY,0);
      if(Math.abs(delta)<.01)return;
      const factor=delta<0?1.14:(1/1.14);
      if(hasSelected)setCameraMode("follow");
      else if(cameraMode==="fit")setCameraMode("free");
      setZoom((value)=>clamp(
        value*factor,
        MIN_FOLLOW_ZOOM,
        MAX_FOLLOW_ZOOM
      ));
    };
    node.addEventListener("wheel",onWheel,{passive:false});
    return ()=>node.removeEventListener("wheel",onWheel);
  },[hasSelected,cameraMode]);

  const visibleCars=(cars||[]).filter((car)=>!car?.retired||car?.retirement_trackside?.visible!==false);

  return <div
    ref={viewportRef}
    className="relative min-h-0 overflow-hidden bg-[#759b3b]"
  >
    <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
      <span className="rounded border border-emerald-400/30 bg-black/45 px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-200">{controlLabel}</span>
      <span className="rounded border border-white/10 bg-black/45 px-2 py-1 text-[9px] font-semibold text-slate-200">Lap {finite(view?.current_lap,1)}/{view?.total_laps??"—"}</span>
      <span className="rounded border border-white/10 bg-black/45 px-2 py-1 text-[9px] font-semibold text-slate-300">{playbackRunning?`${playbackSpeed}× live`:"paused"}</span>
      {rain>0.02?<span className="rounded border border-sky-300/20 bg-black/45 px-2 py-1 text-[9px] font-semibold text-sky-100">RAIN {Math.round(rain*100)}%</span>:null}
    </div>
    <div className="absolute right-3 top-3 z-30 flex items-center gap-1 rounded border border-white/15 bg-black/60 p-1">
      <button type="button" onClick={()=>setCameraMode("fit")} className={"rounded px-2 py-1 text-[9px] font-black "+(cameraMode==="fit"?"bg-white text-black":"text-slate-300")}>FIT</button>
      <button type="button" disabled={!selected} onClick={()=>setCameraMode("follow")} className={"rounded px-2 py-1 text-[9px] font-black "+(cameraMode==="follow"?"bg-cyan-300 text-black":"text-slate-300 disabled:opacity-30")}>FOLLOW</button>
      <button type="button" onClick={()=>{if(cameraMode==="fit")setCameraMode(selected?"follow":"free");changeZoom(1/1.14);}} className="rounded px-2 py-1 text-[10px] font-black text-slate-300">−</button>
      <button type="button" onClick={()=>{if(cameraMode==="fit")setCameraMode(selected?"follow":"free");changeZoom(1.14);}} className="rounded px-2 py-1 text-[10px] font-black text-slate-300">+</button>
    </div>
    {["VSC","SAFETY_CAR","RED_FLAG"].includes(controlMode)?<div className={
      "pointer-events-none absolute left-1/2 top-3 z-40 -translate-x-1/2 rounded border px-4 py-1.5 text-[10px] font-black uppercase tracking-[0.18em] shadow-lg "+
      (controlMode==="RED_FLAG"
        ?"border-rose-200/40 bg-rose-700/90 text-white"
        :"border-amber-200/40 bg-amber-500/90 text-black")
    }>{controlLabel}</div>:null}

    {geometry?<svg ref={svgRef} className="h-full w-full" viewBox={cameraBox.join(" ")} preserveAspectRatio="xMidYMid meet" aria-label="Race track">
      <rect x={baseViewBox[0]} y={baseViewBox[1]} width={baseViewBox[2]} height={baseViewBox[3]} fill={wetness>0.05?"#647f38":"#759b3b"}/>
      <polyline points={polyline} fill="none" stroke="#25292d" strokeWidth={asphaltWidthSvg*1.17} strokeLinecap="round" strokeLinejoin="round" opacity=".7"/>
      <polyline points={polyline} fill="none" stroke="#f5f5f4" strokeWidth={asphaltWidthSvg*1.08} strokeLinecap="round" strokeLinejoin="round"/>
      <polyline points={polyline} fill="none" stroke={wetness>0.08?"#42474c":"#55585d"} strokeWidth={asphaltWidthSvg} strokeLinecap="round" strokeLinejoin="round"/>
      {view?.pit_lane?.available&&pitLanePoints.length>1?<g pointerEvents="none">
        <polyline points={pitPolyline} fill="none" stroke="#202428" strokeWidth={asphaltWidthSvg*.80} strokeLinecap="round" strokeLinejoin="round" opacity=".9"/>
        <polyline points={pitPolyline} fill="none" stroke="#686b70" strokeWidth={asphaltWidthSvg*.62} strokeLinecap="round" strokeLinejoin="round"/>
      </g>:null}
      <StartingGrid cars={cars} geometry={geometry} trackLengthM={trackLengthM} unitsPerMeter={unitsPerMeter}/>
      {visibleCars.map((car)=>{
        const id=carKey(car);
        const statics=carStatics.get(id);
        if(!id||!statics)return null;
        const {palette,calibrated,code,number}=statics;
        const active=String(car?.driver_id||"")===String(selectedDriverId||"");
        const mine=String(car?.team_id||"")===String(playerTeamId||"");
        const renderedCarLength=Math.max(1,calibrated.nativeLength*calibrated.scaleX*CAR_VISUAL_SCALE);
        const renderedCarWidth=Math.max(1,calibrated.nativeWidth*calibrated.scaleY*CAR_VISUAL_SCALE);
        // The outer group is positioned by drawRaceFrame; the inner group
        // carries the heading so markers/badges can stay upright.
        return <g
          key={id}
          ref={registerNode(id,"pos")}
          role="button"
          tabIndex="0"
          aria-label={`${code} P${finite(car.position,0)}`}
          onPointerDown={(event)=>event.stopPropagation()}
          onClick={(event)=>{event.stopPropagation();selectAndFollow(car.driver_id);}}
          onKeyDown={(event)=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();selectAndFollow(car.driver_id);}}}
          style={{cursor:"pointer"}}
        >
          {markerMode?<DriverMarker
            radius={markerRadius}
            color={palette.primary}
            code={code}
            active={active}
            mine={mine}
            retired={car.retired}
            showLabel={active||mine||finite(car.position,99)<=3}
          />:<>
            {active?<circle r={Math.max(2.6,renderedCarLength*.92)} fill="rgba(255,255,255,.06)" stroke="#fff" strokeWidth={Math.max(.45,renderedCarWidth*.24)}/>:null}
            <g ref={registerNode(id,"rot")}>
              <g transform={`scale(${calibrated.scaleX*CAR_VISUAL_SCALE} ${calibrated.scaleY*CAR_VISUAL_SCALE})`}>
                <RaceCarVisual
                  year={year}
                  color={palette.primary}
                  secondary={palette.secondary}
                  accent={palette.accent}
                  selected={active}
                  retired={car.retired}
                  lod={cameraMode==="follow"?"close":"medium"}
                  damageState={car.damage_state}
                  driverNumber={number}
                  sponsorLabel={palette.sponsor}
                  liveryPattern={palette.pattern}
                  historicalModel={palette.model}
                />
              </g>
            </g>
            {car?.team_order?.active?<g pointerEvents="none" transform={`translate(0 ${-Math.max(8,renderedCarLength*.9)})`}>
              <rect x="-7.5" y="-2.4" width="15" height="4.8" rx="1.6" fill="#082f49" stroke="#67e8f9" strokeWidth=".45"/>
              <text x="0" y=".9" textAnchor="middle" fontSize="2.5" fontWeight="900" fill="#cffafe">TEAM</text>
            </g>:null}
          </>}
        </g>;
      })}
    </svg>:<div className="flex h-full items-center justify-center bg-[#182018] text-sm text-slate-500">Canonical track geometry unavailable.</div>}
  </div>;
}

export function RaceViewClassic({
  view,
  trackId,
  year,
  drivers=[],
  teams=[],
  teamBrands=[],
  playerTeamId="",
  selectedDriverId="",
  onSelectDriver,
  playbackRunning=false,
  playbackSpeed=1,
  forecastMessage="",
}){
  void trackId;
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
    <UndercutTrackViewport
      view={view}
      cars={sortedCars}
      trackLengthM={trackLengthM}
      drivers={drivers}
      teams={teams}
      teamBrands={teamBrands}
      selectedDriverId={selectedDriverId}
      onSelectDriver={onSelectDriver}
      year={year}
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

// Shared with the canvas race view (src/components/raceview/RaceViewCanvas.jsx).
export {ControlTower,InfoRail,teamVisualPalette,shortName,driverName,driverNumber,teamName};

// The painted canvas view is loaded lazily (it also imports the panels above).
const RaceViewCanvas=lazy(()=>import("../raceview/RaceViewCanvas.jsx"));
const RENDERER_STORAGE_KEY="f1ml.raceViewRenderer";

function readRendererChoice(){
  try{
    return window.localStorage.getItem(RENDERER_STORAGE_KEY)==="classic"?"classic":"painted";
  }catch{
    return "painted";
  }
}

// Default export used by RaceWeekend: the new painted view, with a switch
// back to the classic SVG view while the new one is being validated.
export default function RaceViewRebuild(props){
  const [renderer,setRenderer]=useState(readRendererChoice);
  const choose=(value)=>{
    setRenderer(value);
    try{window.localStorage.setItem(RENDERER_STORAGE_KEY,value);}catch{/* storage unavailable */}
  };
  const fallback=<div className="flex h-[calc(100vh-145px)] min-h-[650px] items-center justify-center rounded-lg border border-white/10 bg-[#080d13] text-sm text-slate-500">Loading race view…</div>;
  const switcher=<>
    <span className="ml-1 px-1 text-[8px] font-black uppercase tracking-[0.12em] text-slate-500">View</span>
    <button type="button" onClick={()=>choose("painted")} className={"rounded px-2 py-0.5 text-[9px] font-black "+(renderer==="painted"?"bg-amber-300 text-black":"text-slate-300")}>NEW</button>
    <button type="button" onClick={()=>choose("classic")} className={"rounded px-2 py-0.5 text-[9px] font-black "+(renderer==="classic"?"bg-white text-black":"text-slate-300")}>CLASSIC</button>
  </>;
  // The painted view carries the switch in its camera bar; the classic view
  // keeps it floating at the bottom.
  return <div className="relative">
    {renderer==="painted"?null:<div className="absolute bottom-2 right-[316px] z-50 hidden items-center gap-1 rounded border border-white/15 bg-black/70 p-1 lg:flex">{switcher}</div>}
    {renderer==="painted"
      ?<Suspense fallback={fallback}><RaceViewCanvas {...props} rendererSwitch={switcher}/></Suspense>
      :<RaceViewClassic {...props}/>}
  </div>;
}
