// src/components/session/LiveQualifyingSession.jsx
// Live qualifying on the RW2 session core: track view, timing tower, session
// clock, run control for the player's cars and "simulate to the flag".
// The session runs in the browser with the same pace model as the race; the
// final classification is handed to the weekend (completeQualifyingSession).

import React,{Suspense,lazy,useCallback,useEffect,useMemo,useRef,useState}from "react";
import { useGame } from "../../state/GameStore.js";
import { createQualifyingSession } from "../../race2/session/QualifyingSessionEngine.js";
import {
  queueSessionCommand,
  sessionResults,
  sessionTrafficReport,
  setSessionEngineMode,
  stepSessionState,
} from "../../race2/core/SessionSimulation.js";
import { projectRaceStateToRaceView } from "../../race2/adapters/RaceViewProjection.js";
import { completeQualifyingSession } from "../../engine/RaceWeekendEngine.js";
import { weekendWeatherSession } from "../../engine/WeekendWeatherEngine.js";
import {
  currentQualifyingSession,
  qualifyingEntrantsForSession,
  resolveQualifyingRules,
} from "../../engine/QualifyingRulesEngine.js";
import { raceWeekendEngineVersion } from "../../race2/gateway/RaceWeekendGateway.js";
import { RACE_WEEKEND_ENGINES } from "../../race2/contracts/raceContracts.js";
import { shortName, driverName, teamName, teamVisualPalette } from "../race2/RaceViewRebuild.jsx";
import {
  ActionButton,
  Chip,
  HudConditions,
  HudPanel,
  HudTower,
  PlaybackBar,
  SessionHud,
  StatBar,
  TyreDot,
  TyreGauge,
} from "./hud/SessionHud.jsx";

const CanvasTrackViewport=lazy(()=>import("../raceview/RaceViewCanvas.jsx").then((module)=>({default:module.CanvasTrackViewport})));

const SPEEDS=[1,2,4,8,16,32];
// Main-thread budget per animation frame for simulation steps.
const FRAME_BUDGET_MS=10;
const SIMULATE_BUDGET_MS=28;
const VIEW_INTERVAL_MS=80;

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

export function formatLap(ms){
  const value=finite(ms,null);
  if(value==null)return "—";
  const minutes=Math.floor(value/60000);
  const seconds=(value-minutes*60000)/1000;
  return `${minutes}:${seconds.toFixed(3).padStart(6,"0")}`;
}

function formatGap(ms){
  const value=finite(ms,null);
  if(value==null)return "";
  return value<=0?"":`+${(value/1000).toFixed(3)}`;
}

function formatSector(ms){
  const value=finite(ms,null);
  return value==null?"—":(value/1000).toFixed(3);
}

function formatClock(ms){
  const value=Math.max(0,finite(ms,0));
  const total=Math.ceil(value/1000);
  const minutes=Math.floor(total/60);
  const seconds=total%60;
  return `${minutes}:${String(seconds).padStart(2,"0")}`;
}

const PHASE_LABEL={
  garage:"GARAGE",
  pit_exit:"PIT EXIT",
  out:"OUT LAP",
  flying:"FLYING",
  cool:"LAP ABORTED",
  in:"IN LAP",
};

const PHASE_CLASS={
  garage:"text-slate-500",
  pit_exit:"text-sky-300",
  out:"text-sky-300",
  flying:"text-emerald-300",
  cool:"text-rose-300",
  in:"text-amber-300",
};

function onTrack(car){
  return String(car?.pitState?.status??"track")==="track";
}

/** Session view for the track canvas: only cars on track are drawn. */
function sessionTrackView(state){
  const view=projectRaceStateToRaceView(state);
  const trackIds=new Set((state?.cars||[]).filter(onTrack).map((car)=>String(car.carId)));
  return {...view,classification:view.classification.filter((row)=>trackIds.has(String(row?.car_id)))};
}

function runsLeft(car){
  const plan=car?.session?.plan||[];
  return Math.max(0,plan.length-finite(car?.session?.runIndex,0));
}

const ENGINE_OPTIONS=[["save","Save"],["normal","Normal"],["push","Push"]];
const TRAFFIC_CLASS={clear:"text-emerald-300",some:"text-amber-300",heavy:"text-rose-300",in_lap:"text-slate-500"};
const TRAFFIC_LABEL={clear:"Clear",some:"Some traffic",heavy:"Heavy traffic",in_lap:"In lap"};

function tyreLabel(row){
  return row?.compound_name||row?.tyre_id||"Tyre";
}

function trafficText(report,drivers){
  if(!report)return "";
  const who=(row)=>`${shortName(drivers,row.driverId)} ${PHASE_LABEL[row.phase]?.toLowerCase()||row.phase}`;
  if(report.location==="garage"){
    return report.atPitExit.length
      ?`At pit exit if sent now: ${report.atPitExit.slice(0,2).map((row)=>`${who(row)} (${row.gapS>0?"+":""}${row.gapS.toFixed(1)}s)`).join(", ")}`
      :`Pit exit clear · ${report.carsOnTrack} on track`;
  }
  if(report.level==="in_lap")return "";
  const parts=[];
  if(report.ahead)parts.push(`ahead ${who(report.ahead)} ${report.ahead.gapS.toFixed(1)}s`);
  if(report.behind)parts.push(`behind ${who(report.behind)} ${report.behind.gapS.toFixed(1)}s`);
  return parts.length?parts.join(" · "):"No car within 6s";
}

/** Running lap: elapsed time, sectors coloured against own and session bests, delta. */
function LiveLap({car,nowMs,sessionSectorBests}){
  const session=car?.session||{};
  const best=(car?.lapTimes||[]).find((lap)=>lap.timeMs===car.bestLapMs)||null;
  const ownBest=session.bestSectors||[null,null,null];
  const current=session.currentSectors||[];
  const flying=session.phase==="flying"&&session.lapStartedAtMs!=null;
  const elapsed=flying?Math.max(0,nowMs-session.lapStartedAtMs):null;
  let delta=null;
  if(flying&&best?.sectors?.length===3&&current.length){
    delta=current.reduce((sum,value)=>sum+value,0)-best.sectors.slice(0,current.length).reduce((sum,value)=>sum+value,0);
  }
  const shown=flying?current:(car?.lapTimes?.at(-1)?.sectors||[]);
  return <div className="mt-1.5 grid grid-cols-[86px_minmax(0,1fr)_62px] items-center gap-1.5 rounded bg-black/35 px-1.5 py-1">
    <div className="font-mono text-[15px] font-black leading-none text-slate-50">{flying?formatLap(elapsed):formatLap(car?.lastLapMs)}</div>
    <div className="grid grid-cols-3 gap-1">
      {[0,1,2].map((index)=>{
        const value=finite(shown[index],null);
        let tone="bg-white/[0.06] text-slate-500";
        if(value!=null){
          if(sessionSectorBests[index]!=null&&value<=sessionSectorBests[index])tone="bg-fuchsia-500/80 text-white";
          else if(ownBest[index]!=null&&value<=ownBest[index])tone="bg-emerald-500/80 text-black";
          else tone="bg-amber-300/80 text-black";
        }
        return <div key={index} className={"rounded-sm py-0.5 text-center font-mono text-[9.5px] font-bold "+tone}>{value==null?`S${index+1}`:(value/1000).toFixed(2)}</div>;
      })}
    </div>
    <div className={"text-right font-mono text-[11px] font-black "+(delta==null?"text-slate-600":delta<0?"text-emerald-300":"text-amber-300")}>
      {delta==null?(flying?"—":"LAST"):`${delta<0?"−":"+"}${(Math.abs(delta)/1000).toFixed(3)}`}
    </div>
  </div>;
}

function QualiCard({car,state,drivers,onRelease,onBox,onAbort,onLaps,laps,tyreChoice,onTyre,onEngine,sessionSectorBests,position}){
  const phase=car?.session?.phase||"garage";
  const chequered=state?.session?.chequeredAtMs!=null;
  const inGarage=phase==="garage";
  const canRelease=inGarage&&!chequered&&state?.status==="running";
  const canBox=["out","flying","cool"].includes(phase)&&!car?.session?.boxRequested;
  const canAbort=phase==="flying";
  const tyres=(car?.resources?.availableTyres||[]).filter((row)=>row?.tyre_id);
  const usedAvailable=finite(car?.session?.runsCompleted,0)>0&&car?.tyre;
  const engineMode=car?.resources?.engineMode||"normal";
  const report=state?.status==="running"?sessionTrafficReport(state,car.carId):null;
  const next=(car?.session?.plan||[])[finite(car?.session?.runIndex,0)];
  const nextRelease=finite(next?.releaseAtMs,null);
  return <HudPanel className="p-2">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="truncate text-[13px] font-black text-slate-50">{position?<span className="mr-1.5 text-slate-400">P{position}</span>:null}{driverName(drivers,car.driverId)}</div>
        <div className={"text-[9px] font-black tracking-[0.14em] "+(PHASE_CLASS[phase]||"text-slate-400")}>
          {PHASE_LABEL[phase]||phase.toUpperCase()}{car?.session?.boxRequested&&phase!=="in"?" · BOX THIS LAP":""}
          {car?.session?.engineFailure?<span className="text-rose-400"> · ENGINE FAILURE</span>:null}
        </div>
      </div>
      <div className="text-right text-[10px] text-slate-400">
        <div>Best <span className="font-mono text-slate-100">{formatLap(car.bestLapMs)}</span></div>
        <div>{finite(car?.session?.timedLaps,0)} timed · {finite(car?.session?.totalLaps,0)} laps</div>
      </div>
    </div>
    <LiveLap car={car} nowMs={finite(state?.simulationTimeMs,0)} sessionSectorBests={sessionSectorBests}/>
    <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_92px] items-center gap-2">
      <TyreGauge tyre={inGarage?null:car?.tyre}/>
      <StatBar label="Fuel" value={inGarage?0:Math.min(100,finite(car?.fuelKg,0)*4)} text={inGarage?"—":`${finite(car?.fuelKg,0).toFixed(1)} kg`} tone="bg-sky-400"/>
    </div>
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <span className="w-11 text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">Run</span>
      {[1,2,3,4].map((value)=><Chip key={value} disabled={!inGarage} active={laps===value} onClick={()=>onLaps(car.carId,value)}>{value} lap{value>1?"s":""}</Chip>)}
    </div>
    <div className="mt-1 flex flex-wrap items-center gap-1">
      <span className="w-11 text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">Tyres</span>
      {tyres.map((row)=><button key={row.tyre_id} type="button" disabled={!inGarage} onClick={()=>onTyre(car.carId,row.tyre_id)}
        title={tyreLabel(row)}
        className={"rounded-full p-0.5 disabled:opacity-35 "+(tyreChoice===row.tyre_id?"bg-amber-300":"bg-transparent hover:bg-white/10")}>
        <TyreDot tyre={row} size={18}/>
      </button>)}
      {usedAvailable?<Chip disabled={!inGarage} active={tyreChoice==="keep"} onClick={()=>onTyre(car.carId,"keep")}>Used set</Chip>:null}
      {!tyreChoice?<span className="text-[9px] text-slate-500">auto</span>:null}
    </div>
    <div className="mt-1 flex flex-wrap items-center gap-1">
      <span className="w-11 text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">Engine</span>
      {ENGINE_OPTIONS.map(([id,label])=><Chip key={id} tone={id==="push"?"rose":"amber"} disabled={chequered&&inGarage}
        active={engineMode===id} onClick={()=>onEngine(car.carId,id)}>{label}</Chip>)}
    </div>
    <div className="mt-1.5 flex items-center gap-1">
      <ActionButton tone="green" disabled={!canRelease} onClick={()=>onRelease(car.carId)}>Send out</ActionButton>
      <ActionButton disabled={!canBox} onClick={()=>onBox(car.carId)}>Box</ActionButton>
      <ActionButton tone="rose" disabled={!canAbort} onClick={()=>onAbort(car.carId)} title="Abandon this lap, back off and start a new timed lap">Abort lap</ActionButton>
    </div>
    <div className="mt-1 flex min-w-0 gap-1.5 text-[9.5px]">
      {report?<span className={"shrink-0 font-black uppercase tracking-[0.08em] "+(TRAFFIC_CLASS[report.level]||"text-slate-400")}>{TRAFFIC_LABEL[report.level]||report.level}</span>:null}
      <span className="truncate text-slate-400">{report?trafficText(report,drivers)
        :inGarage&&!chequered&&runsLeft(car)>0&&nextRelease!=null?`Planned run at ${formatClock(nextRelease)}`:""}</span>
    </div>
  </HudPanel>;
}

const TOWER_MODES=[
  {id:"best",label:"Best",cells:(row)=>[
    {text:formatLap(row.bestLapMs),cls:row.sessionBest?"text-fuchsia-300":"text-slate-100"},
    {text:formatGap(row.gapMs),cls:"w-[58px] text-slate-400"},
  ]},
  {id:"sectors",label:"Sectors",cells:(row)=>[0,1,2].map((index)=>({
    text:row.bestSectors?.[index]==null?"—":(row.bestSectors[index]/1000).toFixed(2),
    cls:row.purpleSectors?.[index]?"text-fuchsia-300":"text-slate-400",
  }))},
  {id:"status",label:"Status",cells:(row)=>[
    {text:String(row.totalLaps??0),cls:"text-slate-300"},
    {text:PHASE_LABEL[row.phase]||row.phase,cls:"w-[72px] text-[8.5px] font-black tracking-[0.08em] "+(PHASE_CLASS[row.phase]||"text-slate-500")},
  ]},
];

/** Live sessions run for RW2 qualifying (not pre-qualifying). */
export function liveQualifyingAvailable(weekend,session){
  return Boolean(weekend&&session&&weekend.phase==="qualifying"&&session.type==="qualifying"
    &&session.status!=="completed"&&raceWeekendEngineVersion(weekend)===RACE_WEEKEND_ENGINES.RW2);
}

/**
 * Live qualifying session for an RW2 weekend in the "qualifying" phase.
 */
export default function LiveQualifyingSession({gp=null,onActive=null}){
  const gs=useGame((s)=>s.gameState);
  const weekend=gs?.raceWeekendState;
  const candidate=weekend?currentQualifyingSession(weekend):null;
  const current=liveQualifyingAvailable(weekend,candidate)?candidate:null;
  const sessionKey=weekend&&current?`${weekend.key}-${current.id}`:null;
  const targetGp=gp||gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
  const drivers=gs?.drivers||[];
  const teams=gs?.teams||[];
  const teamBrands=gs?.teamBrands||gs?.team_brands||[];
  const year=weekend?.year||gs?.activeYear;
  const playerTeamId=String(gs?.team?.team_id??gs?.team?.id??"");

  const stateRef=useRef(null);
  const [snapshot,setSnapshot]=useState(null);
  const [error,setError]=useState(null);
  const [playing,setPlaying]=useState(false);
  const [speed,setSpeed]=useState(4);
  const [simulating,setSimulating]=useState(false);
  const [selectedCarId,setSelectedCarId]=useState(null);
  const [lapsByCar,setLapsByCar]=useState({});
  const [tyreByCar,setTyreByCar]=useState({});
  const [towerMode,setTowerMode]=useState("best");
  const [saving,setSaving]=useState(false);
  const lastViewRef=useRef(0);

  // Build the session once per qualifying session.
  useEffect(()=>{
    if(!sessionKey||!gs)return;
    try{
      const rule=weekend.qualifying_rule_snapshot||resolveQualifyingRules(gs,targetGp);
      const state=createQualifyingSession(gs,{
        gp:targetGp,
        eligibleDriverIds:qualifyingEntrantsForSession(weekend,current),
        sessionWeather:weekendWeatherSession(gs,current.id),
        rule,
        sessionIndex:Number(current.session_index)||1,
        sessionId:sessionKey,
      });
      state.session.advanceCount=finite(current.advance_count,null);
      stateRef.current=state;
      setSnapshot(state);
      setError(null);
      setPlaying(false);
      setSimulating(false);
    }catch(caught){
      console.error("live qualifying session could not start",caught);
      stateRef.current=null;
      setSnapshot(null);
      setError(caught?.message||"Session could not start");
    }
  // The session is keyed by the weekend session; game-state changes during
  // the session (e.g. autosave) must not rebuild it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[sessionKey]);

  const publish=useCallback((force=false)=>{
    const now=performance.now();
    if(!force&&now-lastViewRef.current<VIEW_INTERVAL_MS)return;
    lastViewRef.current=now;
    setSnapshot(stateRef.current);
  },[]);

  // Real-time playback / fast simulation loop.
  useEffect(()=>{
    if(!playing&&!simulating)return undefined;
    let frame=0;
    let last=performance.now();
    let carryMs=0;
    const loop=(now)=>{
      let state=stateRef.current;
      if(!state||state.status!=="running"){
        setPlaying(false);
        setSimulating(false);
        publish(true);
        return;
      }
      const stepMs=finite(state?.session?.simulation?.stepMs,100);
      const started=performance.now();
      if(simulating){
        while(state.status==="running"&&performance.now()-started<SIMULATE_BUDGET_MS){
          state=stepSessionState(state);
        }
      }else{
        carryMs+=Math.min(250,now-last)*speed;
        let steps=Math.floor(carryMs/stepMs);
        carryMs-=steps*stepMs;
        while(steps>0&&state.status==="running"&&performance.now()-started<FRAME_BUDGET_MS){
          state=stepSessionState(state);
          steps-=1;
        }
        // Behind real time: drop the backlog rather than spiralling.
        if(steps>0)carryMs=0;
      }
      last=now;
      stateRef.current=state;
      publish(state.status!=="running");
      frame=requestAnimationFrame(loop);
    };
    frame=requestAnimationFrame(loop);
    return ()=>cancelAnimationFrame(frame);
  },[playing,simulating,speed,publish]);

  const command=useCallback((payload)=>{
    if(!stateRef.current)return;
    stateRef.current=queueSessionCommand(stateRef.current,payload);
    publish(true);
  },[publish]);

  const release=useCallback((carId)=>{
    const laps=lapsByCar[carId]??2;
    const tyre=tyreByCar[carId]||null;
    const run=tyre==="keep"
      ?{flyingLaps:laps,fuelLaps:laps+3,tyre:"keep"}
      :{flyingLaps:laps,fuelLaps:laps+3,tyre:"new",...(tyre?{tyreId:tyre}:{})};
    command({type:"session_release",carId,run});
    // A used set is the one just fitted: next run defaults back to new.
    if(tyre==="keep")setTyreByCar((previous)=>({...previous,[carId]:null}));
    if(!playing&&!simulating)setPlaying(true);
  },[command,lapsByCar,tyreByCar,playing,simulating]);
  const box=useCallback((carId)=>command({type:"session_box",carId}),[command]);
  const abort=useCallback((carId)=>command({type:"session_abort",carId}),[command]);
  const engine=useCallback((carId,engineMode)=>{
    if(!stateRef.current)return;
    stateRef.current=setSessionEngineMode(stateRef.current,carId,engineMode);
    publish(true);
  },[publish]);
  const setTyre=useCallback((carId,tyre)=>setTyreByCar((previous)=>({...previous,[carId]:previous[carId]===tyre?null:tyre})),[]);
  const setLaps=useCallback((carId,laps)=>setLapsByCar((previous)=>({...previous,[carId]:laps})),[]);

  const confirm=useCallback(()=>{
    const state=stateRef.current;
    if(!state||state.status!=="finished")return;
    setSaving(true);
    try{
      const latest=useGame.getState().gameState;
      const next=completeQualifyingSession(latest,{gp:targetGp,liveSessionResults:sessionResults(state)});
      useGame.setState({gameState:next});
    }finally{
      setSaving(false);
    }
  },[targetGp]);

  // Tell the weekend layout whether the live session is on screen.
  const active=Boolean(current)&&!error;
  useEffect(()=>{
    onActive?.(active);
    return ()=>onActive?.(false);
  },[active,onActive]);

  const view=useMemo(()=>snapshot?sessionTrackView(snapshot):null,[snapshot]);
  const paletteKey=(snapshot?.cars||[]).map((car)=>car.teamId).join("|");
  const paletteCars=useMemo(()=>paletteKey.split("|").filter(Boolean).map((team_id)=>({team_id})),[paletteKey]);

  if(!current)return null;
  if(error)return <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
    Live session unavailable: {error}. Use the quick simulation instead.
  </div>;
  if(!snapshot)return <div className="rounded-lg border border-white/10 p-4 text-sm text-slate-400">Preparing session…</div>;

  const session=snapshot.session||{};
  const remaining=Math.max(0,finite(session.timeLimit,0)-finite(snapshot.simulationTimeMs,0));
  const finished=snapshot.status==="finished";
  const playerCars=(snapshot.cars||[]).filter((car)=>String(car.teamId)===playerTeamId);
  const onTrackCount=(snapshot.cars||[]).filter(onTrack).length;
  const evolution=finite(session.trackEvolution?.paceMultiplier,1);
  const selectedDriverId=(snapshot.cars||[]).find((car)=>car.carId===selectedCarId)?.driverId||"";
  const format=session.singleLap
    ?"Single lap"
    :session.lapAllowance
      ?`${session.lapAllowance} laps per driver`
      :"Unlimited laps";

  const rows=snapshot.classification||[];
  const sessionBest=finite(session.sessionBestLapMs,null);
  const sessionSectorBests=[0,1,2].map((index)=>{
    const values=rows.map((row)=>finite(row?.bestSectors?.[index],null)).filter((value)=>value!=null);
    return values.length?Math.min(...values):null;
  });
  const towerRows=rows.map((row)=>({
    ...row,
    key:row.carId,
    code:shortName(drivers,row.driverId),
    color:teamVisualPalette(teamBrands,row.teamId,year,teamName(teams,row.teamId)).primary,
    mine:String(row.teamId)===playerTeamId,
    muted:row.phase==="garage"&&row.bestLapMs==null,
    sessionBest:row.bestLapMs!=null&&row.bestLapMs===sessionBest,
    purpleSectors:[0,1,2].map((index)=>row.bestSectors?.[index]!=null&&row.bestSectors[index]===sessionSectorBests[index]),
  }));
  const track=view?.track_state||{};
  const positionOf=(carId)=>rows.find((row)=>row.carId===carId&&row.bestLapMs!=null)?.position||null;
  const card=(car)=>car?<QualiCard car={car} state={snapshot} drivers={drivers} position={positionOf(car.carId)}
    laps={lapsByCar[car.carId]??2} onLaps={setLaps} onRelease={release} onBox={box} onAbort={abort}
    tyreChoice={tyreByCar[car.carId]||null} onTyre={setTyre} onEngine={engine} sessionSectorBests={sessionSectorBests}/>:null;
  const cutoff=finite(session.advanceCount,null);

  return <SessionHud
    renderViewport={(hud)=><Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-slate-500">Loading track…</div>}>
      {view&&<CanvasTrackViewport {...hud} view={view} cars={view.classification} paletteCars={paletteCars}
        trackLengthM={Math.max(1,finite(view.track_length_m,1))} drivers={drivers} teams={teams} teamBrands={teamBrands}
        selectedDriverId={selectedDriverId}
        onSelectDriver={(driverId)=>setSelectedCarId((snapshot.cars||[]).find((car)=>car.driverId===driverId)?.carId||null)}
        year={year} trackId={weekend?.track_id||targetGp?.track_id} playbackRunning={playing||simulating}
        playbackSpeed={simulating?60:speed} playerTeamId={playerTeamId}/>}
    </Suspense>}
    tower={<HudTower title={current.label||"Qualifying"} subtitle={session.chequeredAtMs!=null?"🏁":formatClock(remaining)}
      modes={TOWER_MODES} mode={towerMode} onMode={setTowerMode} rows={towerRows} cutoff={cutoff}
      selectedKey={selectedCarId} onSelect={(row)=>setSelectedCarId(row.carId)}
      footer={<div className="border-t border-white/10 px-2.5 py-1 text-[9px] text-slate-500">{format}{cutoff!=null?` · top ${cutoff} go through`:""}</div>}/>}
    conditions={<HudConditions title="Conditions" items={[
      ["Air",Number.isFinite(Number(track.air_temp_c))?`${Number(track.air_temp_c).toFixed(0)}°C`:"—"],
      ["Track",Number.isFinite(Number(track.track_temp_c))?`${Number(track.track_temp_c).toFixed(0)}°C`:"—"],
      ["Rain",`${Math.round(Math.max(0,finite(track.rain_intensity,0))*100)}%`,finite(track.rain_intensity,0)>0.02?"text-sky-300":null],
      ["Wet",`${Math.round(Math.max(0,finite(track.track_wetness,0))*100)}%`],
      ["Grip",`${(evolution*100).toFixed(1)}%`],
      ["On track",String(onTrackCount)],
    ]}/>}
    leftCard={card(playerCars[0])}
    rightCard={card(playerCars[1])}
    centre={<PlaybackBar playing={playing} onToggle={()=>setPlaying((value)=>!value)} speed={speed} speeds={SPEEDS}
      onSpeed={setSpeed} simulating={simulating} onSimulate={()=>{setPlaying(false);setSimulating(true);}} finished={finished}>
      {finished?<ActionButton tone="green" disabled={saving} onClick={confirm}>{saving?"Saving…":"Confirm classification"}</ActionButton>:null}
    </PlaybackBar>}
  />;
}
