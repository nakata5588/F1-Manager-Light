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

function TrafficLine({report,drivers}){
  if(!report)return null;
  const who=(row)=>`${shortName(drivers,row.driverId)} ${PHASE_LABEL[row.phase]?.toLowerCase()||row.phase}`;
  let detail="";
  if(report.location==="garage"){
    detail=report.atPitExit.length
      ?`At pit exit if sent now: ${report.atPitExit.slice(0,3).map((row)=>`${who(row)} (${row.gapS>0?"+":""}${row.gapS.toFixed(1)}s)`).join(", ")}`
      :`Pit exit clear · ${report.carsOnTrack} on track`;
  }else if(report.level!=="in_lap"){
    const parts=[];
    if(report.ahead)parts.push(`ahead ${who(report.ahead)} ${report.ahead.gapS.toFixed(1)}s`);
    if(report.behind)parts.push(`behind ${who(report.behind)} ${report.behind.gapS.toFixed(1)}s`);
    detail=parts.length?parts.join(" · "):"No car within 6s";
  }
  return <div className="mt-1.5 flex gap-1.5 text-[10px]">
    <span className={"font-black uppercase tracking-[0.1em] "+(TRAFFIC_CLASS[report.level]||"text-slate-400")}>{TRAFFIC_LABEL[report.level]||report.level}</span>
    <span className="truncate text-slate-400">{detail}</span>
  </div>;
}

function PlayerCarControl({car,state,drivers,onRelease,onBox,onAbort,onLaps,laps,tyreChoice,onTyre,onEngine}){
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
  return <div className="rounded-lg border border-amber-400/25 bg-amber-400/[0.05] p-2.5">
    <div className="flex items-center justify-between gap-2">
      <div>
        <div className="text-sm font-bold text-slate-100">{driverName(drivers,car.driverId)}</div>
        <div className={"text-[10px] font-black tracking-[0.14em] "+(PHASE_CLASS[phase]||"text-slate-400")}>
          {PHASE_LABEL[phase]||phase.toUpperCase()}
          {car?.session?.boxRequested&&phase!=="in"?" · BOX THIS LAP":""}
        </div>
      </div>
      <div className="text-right text-[11px] text-slate-400">
        <div>Best <span className="font-mono text-slate-100">{formatLap(car.bestLapMs)}</span></div>
        <div>{finite(car?.session?.timedLaps,0)} timed · {finite(car?.session?.totalLaps,0)} laps</div>
      </div>
    </div>
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="text-slate-500">Timed laps</span>
      {[1,2,3,4].map((value)=><button key={value} type="button" disabled={!inGarage}
        onClick={()=>onLaps(car.carId,value)}
        className={"rounded px-2 py-0.5 font-bold disabled:opacity-40 "+(laps===value?"bg-amber-300 text-black":"bg-white/10 text-slate-200")}>
        {value}
      </button>)}
      <span className="flex-1"/>
      <button type="button" disabled={!canRelease} onClick={()=>onRelease(car.carId)}
        className="rounded bg-emerald-400 px-2.5 py-1 font-black text-black disabled:opacity-30">Send out</button>
      <button type="button" disabled={!canBox} onClick={()=>onBox(car.carId)}
        className="rounded bg-white/15 px-2.5 py-1 font-black text-slate-100 disabled:opacity-30">Box</button>
      <button type="button" disabled={!canAbort} onClick={()=>onAbort(car.carId)} title="Abandon this lap, back off and start a new timed lap"
        className="rounded bg-rose-500/80 px-2.5 py-1 font-black text-white disabled:opacity-30">Abort lap</button>
    </div>
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="text-slate-500">Tyres</span>
      {tyres.map((row)=><button key={row.tyre_id} type="button" disabled={!inGarage}
        onClick={()=>onTyre(car.carId,row.tyre_id)}
        className={"rounded px-2 py-0.5 font-bold disabled:opacity-40 "+(tyreChoice===row.tyre_id?"bg-amber-300 text-black":"bg-white/10 text-slate-200")}>
        {tyreLabel(row)}
      </button>)}
      {usedAvailable&&<button type="button" disabled={!inGarage} onClick={()=>onTyre(car.carId,"keep")}
        className={"rounded px-2 py-0.5 font-bold disabled:opacity-40 "+(tyreChoice==="keep"?"bg-amber-300 text-black":"bg-white/10 text-slate-200")}>
        Used set ({tyreLabel(car.tyre)})
      </button>}
      {!tyreChoice&&<span className="text-[10px] text-slate-500">auto (grippiest for conditions)</span>}
    </div>
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
      <span className="text-slate-500">Engine</span>
      {ENGINE_OPTIONS.map(([id,label])=><button key={id} type="button" disabled={chequered&&inGarage}
        onClick={()=>onEngine(car.carId,id)}
        className={"rounded px-2 py-0.5 font-bold disabled:opacity-40 "+(engineMode===id?(id==="push"?"bg-rose-400 text-black":"bg-amber-300 text-black"):"bg-white/10 text-slate-200")}>
        {label}
      </button>)}
      <span className="text-[10px] text-slate-500">{engineMode==="push"?"faster on the straights · more fuel and heat":engineMode==="save"?"slower · spares the engine":""}</span>
    </div>
    <TrafficLine report={report} drivers={drivers}/>
    {inGarage&&!chequered&&<div className="mt-1 text-[10px] text-slate-500">
      {runsLeft(car)>0&&nextRelease!=null
        ?`Planned run ${finite(car?.session?.runIndex,0)+1} at ${formatClock(nextRelease)} · ${runsLeft(car)} run(s) planned`
        :"No run planned — send the car out to run again."}
    </div>}
  </div>;
}

function TimingTower({state,drivers,teams,teamBrands,year,playerTeamId,selectedCarId,onSelect}){
  const rows=state?.classification||[];
  const carById=useMemo(()=>new Map((state?.cars||[]).map((car)=>[car.carId,car])),[state?.cars]);
  const bestSectors=useMemo(()=>[0,1,2].map((index)=>{
    const values=rows.map((row)=>finite(row?.bestSectors?.[index],null)).filter((value)=>value!=null);
    return values.length?Math.min(...values):null;
  }),[rows]);
  const sessionBest=finite(state?.session?.sessionBestLapMs,null);
  const cutoff=finite(state?.session?.advanceCount,null);
  return <div className="overflow-auto">
    <table className="w-full text-[11px]">
      <thead className="sticky top-0 bg-[#0b1017] text-[9px] uppercase tracking-[0.12em] text-slate-500">
        <tr>
          <th className="px-1.5 py-1 text-left">P</th>
          <th className="px-1.5 py-1 text-left">Driver</th>
          <th className="px-1.5 py-1 text-right">Best</th>
          <th className="px-1.5 py-1 text-right">Gap</th>
          <th className="px-1 py-1 text-right">S1</th>
          <th className="px-1 py-1 text-right">S2</th>
          <th className="px-1 py-1 text-right">S3</th>
          <th className="px-1 py-1 text-right">Laps</th>
          <th className="px-1.5 py-1 text-left">Status</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row,index)=>{
          const car=carById.get(row.carId);
          const player=String(row.teamId)===String(playerTeamId);
          const palette=teamVisualPalette(teamBrands,row.teamId,year,teamName(teams,row.teamId));
          const phase=car?.session?.phase||row.phase||"garage";
          const selected=selectedCarId===row.carId;
          const cut=cutoff!=null&&index===cutoff;
          return <tr key={row.carId}
            onClick={()=>onSelect(row.carId)}
            className={"cursor-pointer border-t "+(cut?"border-t-rose-500/70 ":"border-t-white/5 ")+(selected?"bg-white/10 ":player?"bg-amber-400/[0.07] ":"")}>
            <td className="px-1.5 py-1 font-mono text-slate-400">{row.position}</td>
            <td className="px-1.5 py-1">
              <span className="mr-1.5 inline-block h-2.5 w-1 rounded-sm align-middle" style={{background:palette.primary}}/>
              <span className={"font-bold "+(player?"text-amber-200":"text-slate-100")}>{shortName(drivers,row.driverId)}</span>
            </td>
            <td className={"px-1.5 py-1 text-right font-mono "+(row.bestLapMs!=null&&row.bestLapMs===sessionBest?"text-fuchsia-300":"text-slate-100")}>{formatLap(row.bestLapMs)}</td>
            <td className="px-1.5 py-1 text-right font-mono text-slate-400">{formatGap(row.gapMs)}</td>
            {[0,1,2].map((index)=>{
              const value=finite(row?.bestSectors?.[index],null);
              const purple=value!=null&&value===bestSectors[index];
              return <td key={index} className={"px-1 py-1 text-right font-mono "+(purple?"text-fuchsia-300":"text-slate-400")}>{formatSector(value)}</td>;
            })}
            <td className="px-1 py-1 text-right font-mono text-slate-400">{row.totalLaps}</td>
            <td className={"px-1.5 py-1 text-[9px] font-black tracking-[0.1em] "+(PHASE_CLASS[phase]||"text-slate-500")}>{PHASE_LABEL[phase]||phase}</td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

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

  return <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0b1017]">
    <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-3 py-2">
      <div>
        <div className="text-[9px] font-black uppercase tracking-[0.18em] text-slate-500">Live session</div>
        <div className="text-sm font-bold text-slate-100">{current.label||"Qualifying"} · {format}</div>
      </div>
      <div className="rounded bg-black/50 px-3 py-1 text-center">
        <div className="text-[8px] font-black uppercase tracking-[0.18em] text-slate-500">{session.chequeredAtMs!=null?"Chequered flag":"Remaining"}</div>
        <div className="font-mono text-lg font-black text-slate-100">{session.chequeredAtMs!=null?"🏁":formatClock(remaining)}</div>
      </div>
      <div className="text-[11px] text-slate-400">
        <div>{onTrackCount} on track</div>
        <div>Track grip {(evolution*100).toFixed(1)}%</div>
      </div>
      <div className="flex-1"/>
      {!finished&&<>
        <button type="button" disabled={simulating} onClick={()=>setPlaying((value)=>!value)}
          className="rounded bg-white/15 px-3 py-1.5 text-xs font-black text-slate-100 disabled:opacity-40">
          {playing?"Pause":"Play"}
        </button>
        <div className="flex overflow-hidden rounded border border-white/15">
          {SPEEDS.map((value)=><button key={value} type="button" onClick={()=>setSpeed(value)}
            className={"px-2 py-1 text-[10px] font-black "+(speed===value?"bg-amber-300 text-black":"text-slate-300")}>{value}x</button>)}
        </div>
        <button type="button" disabled={simulating} onClick={()=>{setPlaying(false);setSimulating(true);}}
          className="rounded bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-950 disabled:opacity-50">
          {simulating?"Simulating…":"Simulate to flag"}
        </button>
      </>}
      {finished&&<button type="button" disabled={saving} onClick={confirm}
        className="rounded bg-emerald-400 px-4 py-1.5 text-xs font-black text-black disabled:opacity-50">
        {saving?"Saving…":"Confirm classification"}
      </button>}
    </div>
    <div className="grid h-[calc(100vh-8.5rem)] min-h-[600px] lg:grid-cols-[440px_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col border-r border-white/10">
        {playerCars.length>0&&<div className="grid gap-2 border-b border-white/10 p-2">
          {playerCars.map((car)=><PlayerCarControl key={car.carId} car={car} state={snapshot} drivers={drivers}
            laps={lapsByCar[car.carId]??2} onLaps={setLaps} onRelease={release} onBox={box} onAbort={abort}
            tyreChoice={tyreByCar[car.carId]||null} onTyre={setTyre} onEngine={engine}/>)}
        </div>}
        <div className="min-h-0 flex-1 overflow-auto">
          <TimingTower state={snapshot} drivers={drivers} teams={teams} teamBrands={teamBrands} year={year}
            playerTeamId={playerTeamId} selectedCarId={selectedCarId} onSelect={setSelectedCarId}/>
        </div>
      </div>
      <div className="relative grid min-h-[360px]">
        <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-slate-500">Loading track…</div>}>
          {view&&<CanvasTrackViewport
            view={view}
            cars={view.classification}
            paletteCars={paletteCars}
            trackLengthM={Math.max(1,finite(view.track_length_m,1))}
            drivers={drivers}
            teams={teams}
            teamBrands={teamBrands}
            selectedDriverId={selectedDriverId}
            onSelectDriver={(driverId)=>setSelectedCarId((snapshot.cars||[]).find((car)=>car.driverId===driverId)?.carId||null)}
            year={year}
            trackId={weekend?.track_id||targetGp?.track_id}
            playbackRunning={playing||simulating}
            playbackSpeed={simulating?60:speed}
            playerTeamId={playerTeamId}
          />}
        </Suspense>
      </div>
    </div>
  </div>;
}
