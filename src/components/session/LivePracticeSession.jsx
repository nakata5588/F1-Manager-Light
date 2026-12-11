// src/components/session/LivePracticeSession.jsx
// Live practice on the RW2 session core. The track is the main view; the
// player runs programmes, changes the setup in the garage between runs,
// reads the driver's feedback and builds knowledge and confidence.

import React,{Suspense,lazy,useCallback,useEffect,useMemo,useRef,useState}from "react";
import { useGame } from "../../state/GameStore.js";
import {
  PRACTICE_RUN_PROGRAMMES,
  completeLivePracticeSession,
  createPracticeSession,
  initialPracticeRecord,
  practiceRunPatch,
  recordPracticeRun,
  setPracticeCarSetup,
} from "../../race2/session/PracticeSessionEngine.js";
import { queueSessionCommand, stepSessionState } from "../../race2/core/SessionSimulation.js";
import { projectRaceStateToRaceView } from "../../race2/adapters/RaceViewProjection.js";
import { completePracticeSession } from "../../engine/RaceWeekendEngine.js";
import { weekendWeatherSession } from "../../engine/WeekendWeatherEngine.js";
import { raceWeekendEngineVersion } from "../../race2/gateway/RaceWeekendGateway.js";
import { RACE_WEEKEND_ENGINES } from "../../race2/contracts/raceContracts.js";
import { SETUP_CONTROLS, setupControlsForYear } from "../../domain/carSetup.js";
import { shortName, driverName, teamName, teamVisualPalette } from "../race2/RaceViewRebuild.jsx";

const CanvasTrackViewport=lazy(()=>import("../raceview/RaceViewCanvas.jsx").then((module)=>({default:module.CanvasTrackViewport})));

const SPEEDS=[1,2,4,8,16,32];
const FRAME_BUDGET_MS=10;
const SIMULATE_BUDGET_MS=28;
const VIEW_INTERVAL_MS=80;

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const formatLap=(ms)=>{
  const value=finite(ms,null);
  if(value==null)return "—";
  const minutes=Math.floor(value/60000);
  return `${minutes}:${((value-minutes*60000)/1000).toFixed(3).padStart(6,"0")}`;
};
const formatClock=(ms)=>{
  const total=Math.ceil(Math.max(0,finite(ms,0))/1000);
  return `${Math.floor(total/60)}:${String(total%60).padStart(2,"0")}`;
};
const PHASE_LABEL={garage:"GARAGE",pit_exit:"PIT EXIT",out:"OUT LAP",flying:"RUNNING",in:"IN LAP"};
const onTrack=(car)=>String(car?.pitState?.status??"track")==="track";

/** Live practice is available for RW2 weekends in the practice phase. */
export function livePracticeAvailable(weekend){
  return Boolean(weekend&&weekend.phase==="practice"&&raceWeekendEngineVersion(weekend)===RACE_WEEKEND_ENGINES.RW2);
}

function Meter({label,title,value,tone}){
  const pct=Math.max(0,Math.min(100,finite(value,0)));
  return <div title={title}>
    <div className="flex justify-between text-[9px] uppercase tracking-[0.1em] text-slate-500"><span>{label}</span><span className="font-mono text-slate-300">{Math.round(pct)}</span></div>
    <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-white/10"><div className={"h-full "+tone} style={{width:`${pct}%`}}/></div>
  </div>;
}

function PracticeCarPanel({car,record,year,drivers,running,programme,onProgramme,onRelease,onBox,onSetup}){
  const phase=car?.session?.phase||"garage";
  const inGarage=phase==="garage";
  const controls=setupControlsForYear(year);
  const lastRun=record?.runs?.at(-1)||null;
  return <div className="rounded-lg border border-cyan-400/20 bg-cyan-400/[0.04] p-2.5">
    <div className="flex items-start justify-between gap-2">
      <div>
        <div className="text-sm font-bold text-slate-100">{driverName(drivers,car.driverId)}</div>
        <div className="text-[10px] font-black tracking-[0.14em] text-cyan-300">{PHASE_LABEL[phase]||phase.toUpperCase()}</div>
      </div>
      <div className="text-right text-[11px] text-slate-400">
        <div>Best <span className="font-mono text-slate-100">{formatLap(car.bestLapMs)}</span></div>
        <div>{finite(car?.session?.timedLaps,0)} timed laps · {record?.runs?.length||0} runs</div>
      </div>
    </div>
    <div className="mt-2 grid grid-cols-3 gap-2">
      <Meter label="Setup" title="Setup knowledge: how close the engineer's proposals get" value={record?.knowledge} tone="bg-violet-400"/>
      <Meter label="Race runs" title="Race knowledge from long runs: how much of the setup gain holds in the race" value={record?.raceKnowledge} tone="bg-emerald-400"/>
      <Meter label="Confidence" title="Driver confidence in the car: steadier, fewer mistakes" value={record?.confidence} tone="bg-amber-300"/>
    </div>
    <div className="mt-2 grid grid-cols-2 gap-1">
      {Object.values(PRACTICE_RUN_PROGRAMMES).map((row)=><button key={row.id} type="button" disabled={!inGarage}
        onClick={()=>onProgramme(car.carId,row.id)}
        className={"rounded px-2 py-1 text-[10px] font-bold disabled:opacity-40 "+(programme===row.id?"bg-cyan-300 text-black":"bg-white/10 text-slate-200")}>
        {row.label} · {row.flyingLaps}L
      </button>)}
    </div>
    <div className="mt-2 flex gap-1.5">
      <button type="button" disabled={!inGarage||!running} onClick={()=>onRelease(car.carId)}
        className="flex-1 rounded bg-emerald-400 px-2 py-1 text-[11px] font-black text-black disabled:opacity-30">Send out</button>
      <button type="button" disabled={inGarage||car?.session?.boxRequested} onClick={()=>onBox(car.carId)}
        className="flex-1 rounded bg-white/15 px-2 py-1 text-[11px] font-black text-slate-100 disabled:opacity-30">Box</button>
    </div>
    <div className="mt-2 border-t border-white/10 pt-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-500">Setup {inGarage?"":"· locked while running"}</span>
        <button type="button" disabled={!inGarage} onClick={()=>onSetup(car.carId,{...record.proposal})}
          className="rounded bg-violet-400/20 px-2 py-0.5 text-[9px] font-bold text-violet-100 disabled:opacity-40">Use engineer's proposal</button>
      </div>
      {controls.map((id)=>{
        const control=SETUP_CONTROLS[id];
        const value=finite(record?.values?.[id],50);
        const proposal=finite(record?.proposal?.[id],null);
        return <label key={id} className="mb-1 block">
          <div className="flex justify-between text-[9px] text-slate-400"><span>{control.label}</span><span className="font-mono">{value}{proposal!=null?` · eng. ${proposal}`:""}</span></div>
          <input type="range" min="0" max="100" step="1" value={value} disabled={!inGarage}
            onChange={(event)=>onSetup(car.carId,{...record.values,[id]:Number(event.target.value)})}
            className="w-full accent-cyan-300"/>
          <div className="flex justify-between text-[8px] text-slate-600"><span>{control.low}</span><span>{control.high}</span></div>
        </label>;
      })}
    </div>
    {lastRun?<div className="mt-2 rounded border border-white/10 bg-black/20 p-2 text-[10px] text-slate-300">
      <div className="font-bold text-slate-100">Last run · {PRACTICE_RUN_PROGRAMMES[lastRun.programme]?.label} · {lastRun.timedLaps} laps · setup {lastRun.quality}%</div>
      {lastRun.feedback.length
        ?lastRun.feedback.map((text)=><div key={text}>“{text}”</div>)
        :<div className="text-emerald-300">“The car feels good.”</div>}
    </div>:null}
  </div>;
}

export default function LivePracticeSession({onActive=null}){
  const gs=useGame((s)=>s.gameState);
  const weekend=gs?.raceWeekendState;
  const available=livePracticeAvailable(weekend);
  const sessionKey=available?`${weekend.key}-practice`:null;
  const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
  const drivers=gs?.drivers||[];
  const teams=gs?.teams||[];
  const teamBrands=gs?.teamBrands||gs?.team_brands||[];
  const year=weekend?.year||gs?.activeYear;
  const playerTeamId=String(gs?.team?.team_id??gs?.team?.id??"");

  const stateRef=useRef(null);
  const recordsRef=useRef({});
  const lastPhaseRef=useRef({});
  const lastTimedRef=useRef({});
  const runProgrammeRef=useRef({});
  const [snapshot,setSnapshot]=useState(null);
  const [records,setRecords]=useState({});
  const [programmes,setProgrammes]=useState({});
  const [error,setError]=useState(null);
  const [playing,setPlaying]=useState(false);
  const [speed,setSpeed]=useState(4);
  const [simulating,setSimulating]=useState(false);
  const [selectedCarId,setSelectedCarId]=useState(null);
  const lastViewRef=useRef(0);

  useEffect(()=>{
    if(!sessionKey||!gs)return;
    try{
      let state=createPracticeSession(gs,{gp,sessionWeather:weekendWeatherSession(gs,"practice"),sessionId:sessionKey});
      const initial={};
      for(const car of state.cars){
        if(String(car.teamId)!==playerTeamId)continue;
        const record=initialPracticeRecord(state,car,{previous:weekend?.car_setups?.[car.driverId],seed:sessionKey});
        initial[car.carId]=record;
        state=setPracticeCarSetup(state,car.carId,record.values);
        // The player's cars stay in the garage until sent out.
        state=queueSessionCommand(state,{type:"session_plan",carId:car.carId,runs:[]});
        lastPhaseRef.current[car.carId]="garage";
        lastTimedRef.current[car.carId]=0;
      }
      stateRef.current=state;
      recordsRef.current=initial;
      setRecords(initial);
      setSnapshot(state);
      setError(null);
      setPlaying(false);
      setSimulating(false);
    }catch(caught){
      console.error("live practice session could not start",caught);
      setError(caught?.message||"Session could not start");
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[sessionKey]);

  // A run ends when a player's car is back in the garage: record it.
  const recordFinishedRuns=useCallback((state)=>{
    let changed=false;
    const next={...recordsRef.current};
    for(const car of state.cars){
      const record=next[car.carId];
      if(!record)continue;
      const phase=car?.session?.phase||"garage";
      const previous=lastPhaseRef.current[car.carId];
      lastPhaseRef.current[car.carId]=phase;
      if(phase!=="garage"||previous==="garage"||previous==null)continue;
      const timed=finite(car?.session?.timedLaps,0);
      const laps=timed-finite(lastTimedRef.current[car.carId],0);
      lastTimedRef.current[car.carId]=timed;
      const rating=(gs?.driverRatings||[]).find((row)=>String(row?.driver_id??row?.id)===String(car.driverId))||{};
      next[car.carId]=recordPracticeRun(record,{
        state,car,programmeId:runProgrammeRef.current[car.carId]||"setup",timedLaps:laps,
        bestLapMs:car.bestLapMs,technicalFeedback:finite(rating?.technical_feedback,60),seed:sessionKey,
      });
      changed=true;
    }
    if(changed){recordsRef.current=next;setRecords(next);}
  },[gs?.driverRatings,sessionKey]);

  const publish=useCallback((force=false)=>{
    const now=performance.now();
    if(!force&&now-lastViewRef.current<VIEW_INTERVAL_MS)return;
    lastViewRef.current=now;
    recordFinishedRuns(stateRef.current);
    setSnapshot(stateRef.current);
  },[recordFinishedRuns]);

  useEffect(()=>{
    if(!playing&&!simulating)return undefined;
    let frame=0;
    let last=performance.now();
    let carryMs=0;
    const loop=(now)=>{
      let state=stateRef.current;
      if(!state||state.status!=="running"){setPlaying(false);setSimulating(false);publish(true);return;}
      const stepMs=finite(state?.session?.simulation?.stepMs,100);
      const started=performance.now();
      if(simulating){
        while(state.status==="running"&&performance.now()-started<SIMULATE_BUDGET_MS){
          state=stepSessionState(state);
          // Keep run records exact at high speed: check every step.
          stateRef.current=state;
          recordFinishedRuns(state);
        }
      }else{
        carryMs+=Math.min(250,now-last)*speed;
        let steps=Math.floor(carryMs/stepMs);
        carryMs-=steps*stepMs;
        while(steps>0&&state.status==="running"&&performance.now()-started<FRAME_BUDGET_MS){
          state=stepSessionState(state);
          stateRef.current=state;
          recordFinishedRuns(state);
          steps-=1;
        }
        if(steps>0)carryMs=0;
      }
      last=now;
      stateRef.current=state;
      publish(state.status!=="running");
      frame=requestAnimationFrame(loop);
    };
    frame=requestAnimationFrame(loop);
    return ()=>cancelAnimationFrame(frame);
  },[playing,simulating,speed,publish,recordFinishedRuns]);

  const setProgramme=useCallback((carId,id)=>setProgrammes((previous)=>({...previous,[carId]:id})),[]);
  const release=useCallback((carId)=>{
    if(!stateRef.current)return;
    const programme=programmes[carId]||"setup";
    runProgrammeRef.current[carId]=programme;
    stateRef.current=queueSessionCommand(stateRef.current,{type:"session_release",carId,run:practiceRunPatch(programme)});
    if(!playing&&!simulating)setPlaying(true);
    publish(true);
  },[programmes,playing,simulating,publish]);
  const box=useCallback((carId)=>{
    if(!stateRef.current)return;
    stateRef.current=queueSessionCommand(stateRef.current,{type:"session_box",carId});
    publish(true);
  },[publish]);
  const changeSetup=useCallback((carId,values)=>{
    const state=stateRef.current;
    const next=setPracticeCarSetup(state,carId,values);
    if(next===state)return;
    stateRef.current=next;
    const updated={...recordsRef.current,[carId]:{...recordsRef.current[carId],values:{...values}}};
    recordsRef.current=updated;
    setRecords(updated);
    publish(true);
  },[publish]);

  const confirm=useCallback(()=>{
    const state=stateRef.current;
    if(!state)return;
    const byDriver={};
    for(const [carId,record] of Object.entries(recordsRef.current))byDriver[carId]=record;
    const latest=useGame.getState().gameState;
    const next=completeLivePracticeSession(latest,{gp,state,records:byDriver},completePracticeSession);
    useGame.setState({gameState:next});
  },[gp]);

  const view=useMemo(()=>{
    if(!snapshot)return null;
    const projected=projectRaceStateToRaceView(snapshot);
    const ids=new Set((snapshot.cars||[]).filter(onTrack).map((car)=>String(car.carId)));
    return {...projected,classification:projected.classification.filter((row)=>ids.has(String(row?.car_id)))};
  },[snapshot]);
  // Tell the weekend layout whether the live session is on screen.
  const active=available&&!error;
  useEffect(()=>{
    onActive?.(active);
    return ()=>onActive?.(false);
  },[active,onActive]);
  const paletteKey=(snapshot?.cars||[]).map((car)=>car.teamId).join("|");
  const paletteCars=useMemo(()=>paletteKey.split("|").filter(Boolean).map((team_id)=>({team_id})),[paletteKey]);

  if(!available)return null;
  if(error)return <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">Live practice unavailable: {error}.</div>;
  if(!snapshot)return <div className="rounded-lg border border-white/10 p-4 text-sm text-slate-400">Preparing practice…</div>;

  const session=snapshot.session||{};
  const remaining=Math.max(0,finite(session.timeLimit,0)-finite(snapshot.simulationTimeMs,0));
  const finished=snapshot.status==="finished";
  const running=snapshot.status==="running"&&session.chequeredAtMs==null;
  const playerCars=(snapshot.cars||[]).filter((car)=>String(car.teamId)===playerTeamId);
  const rows=snapshot.classification||[];
  const sessionBest=finite(session.sessionBestLapMs,null);
  const selectedDriverId=(snapshot.cars||[]).find((car)=>car.carId===selectedCarId)?.driverId||"";

  return <div className="overflow-hidden rounded-xl border border-cyan-400/20 bg-[#0b1017]">
    <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-3 py-2">
      <div>
        <div className="text-[9px] font-black uppercase tracking-[0.18em] text-cyan-300">Live practice</div>
        <div className="text-sm font-bold text-slate-100">Practice · learn the car and the circuit</div>
      </div>
      <div className="rounded bg-black/50 px-3 py-1 text-center">
        <div className="text-[8px] font-black uppercase tracking-[0.18em] text-slate-500">{session.chequeredAtMs!=null?"Chequered flag":"Remaining"}</div>
        <div className="font-mono text-lg font-black text-slate-100">{session.chequeredAtMs!=null?"🏁":formatClock(remaining)}</div>
      </div>
      <div className="flex-1"/>
      {!finished&&<>
        <button type="button" disabled={simulating} onClick={()=>setPlaying((value)=>!value)}
          className="rounded bg-white/15 px-3 py-1.5 text-xs font-black text-slate-100 disabled:opacity-40">{playing?"Pause":"Play"}</button>
        <div className="flex overflow-hidden rounded border border-white/15">
          {SPEEDS.map((value)=><button key={value} type="button" onClick={()=>setSpeed(value)}
            className={"px-2 py-1 text-[10px] font-black "+(speed===value?"bg-cyan-300 text-black":"text-slate-300")}>{value}x</button>)}
        </div>
        <button type="button" disabled={simulating} onClick={()=>{setPlaying(false);setSimulating(true);}}
          className="rounded bg-slate-100 px-3 py-1.5 text-xs font-black text-slate-950 disabled:opacity-50">{simulating?"Simulating…":"Simulate to flag"}</button>
      </>}
      <button type="button" onClick={confirm}
        className={"rounded px-4 py-1.5 text-xs font-black "+(finished?"bg-emerald-400 text-black":"bg-white/10 text-slate-200")}>
        {finished?"Finish practice":"End practice now"}
      </button>
    </div>
    <div className="grid lg:h-[calc(100vh-8.5rem)] lg:min-h-[600px] lg:grid-cols-[400px_minmax(0,1fr)_260px]">
      <div className="min-h-0 overflow-y-auto border-r border-white/10 p-2">
        <div className="grid gap-2">
          {playerCars.map((car)=><PracticeCarPanel key={car.carId} car={car} record={records[car.carId]} year={year}
            drivers={drivers} running={running} programme={programmes[car.carId]||"setup"}
            onProgramme={setProgramme} onRelease={release} onBox={box} onSetup={changeSetup}/>)}
        </div>
      </div>
      <div className="relative grid min-h-[480px]">
        <Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-slate-500">Loading track…</div>}>
          {view&&<CanvasTrackViewport view={view} cars={view.classification} paletteCars={paletteCars}
            trackLengthM={Math.max(1,finite(view.track_length_m,1))} drivers={drivers} teams={teams} teamBrands={teamBrands}
            selectedDriverId={selectedDriverId}
            onSelectDriver={(driverId)=>setSelectedCarId((snapshot.cars||[]).find((car)=>car.driverId===driverId)?.carId||null)}
            year={year} trackId={weekend?.track_id||gp?.track_id} playbackRunning={playing||simulating}
            playbackSpeed={simulating?60:speed} playerTeamId={playerTeamId}/>}
        </Suspense>
      </div>
      <div className="max-h-[480px] min-h-0 overflow-y-auto border-l border-white/10 lg:max-h-none">
        <table className="w-full text-[11px]">
          <thead className="sticky top-0 bg-[#0b1017] text-[9px] uppercase tracking-[0.12em] text-slate-500">
            <tr><th className="px-1.5 py-1 text-left">P</th><th className="px-1.5 py-1 text-left">Driver</th><th className="px-1.5 py-1 text-right">Best</th><th className="px-1 py-1 text-right">Laps</th></tr>
          </thead>
          <tbody>
            {rows.map((row)=>{
              const player=String(row.teamId)===playerTeamId;
              const palette=teamVisualPalette(teamBrands,row.teamId,year,teamName(teams,row.teamId));
              return <tr key={row.carId} onClick={()=>setSelectedCarId(row.carId)}
                className={"cursor-pointer border-t border-white/5 "+(selectedCarId===row.carId?"bg-white/10":player?"bg-cyan-400/[0.07]":"")}>
                <td className="px-1.5 py-1 font-mono text-slate-400">{row.position}</td>
                <td className="px-1.5 py-1"><span className="mr-1.5 inline-block h-2.5 w-1 rounded-sm align-middle" style={{background:palette.primary}}/><span className={"font-bold "+(player?"text-cyan-200":"text-slate-100")}>{shortName(drivers,row.driverId)}</span></td>
                <td className={"px-1.5 py-1 text-right font-mono "+(row.bestLapMs!=null&&row.bestLapMs===sessionBest?"text-fuchsia-300":"text-slate-100")}>{formatLap(row.bestLapMs)}</td>
                <td className="px-1 py-1 text-right font-mono text-slate-400">{row.totalLaps}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    </div>
  </div>;
}
