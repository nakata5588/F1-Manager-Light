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
import { driverRaceEngineerAssignment } from "../../domain/driverStaffAssignments.js";
import { staffRoleRatingForStaff } from "../../domain/staffPerformance.js";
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
  TyreGauge,
  formatGapMs,
} from "./hud/SessionHud.jsx";
import { weekendTrackTestKnowledge } from "../../domain/privateTesting.js";

const CanvasTrackViewport=lazy(()=>import("../raceview/RaceViewCanvas.jsx").then((module)=>({default:module.CanvasTrackViewport})));

// Race engineer skill for a driver (assigned engineer's role score).
function raceEngineerSkill(gs,driverId){
  try{
    const assignment=driverRaceEngineerAssignment(gs,driverId);
    const staffId=assignment?.staff_id??assignment?.staffId;
    if(!staffId)return 60;
    const score=Number(staffRoleRatingForStaff(gs,staffId,"race_engineer")?.score);
    return Number.isFinite(score)?score:60;
  }catch{return 60;}
}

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

const PROGRAMME_SHORT={installation:"Install",setup:"Setup",long_run:"Long run",quali_sim:"Quali sim"};

function PracticeCard({car,record,drivers,running,programme,onProgramme,onRelease,onBox,onGarage,garageOpen}){
  const phase=car?.session?.phase||"garage";
  const inGarage=phase==="garage";
  const lastRun=record?.runs?.at(-1)||null;
  return <HudPanel className="p-2">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="truncate text-[13px] font-black text-slate-50">{driverName(drivers,car.driverId)}</div>
        <div className="text-[9px] font-black tracking-[0.14em] text-cyan-300">{PHASE_LABEL[phase]||phase.toUpperCase()}{car?.session?.boxRequested&&!inGarage?" · BOXING":""}</div>
      </div>
      <div className="text-right text-[10px] text-slate-400">
        <div>Best <span className="font-mono text-slate-100">{formatLap(car.bestLapMs)}</span></div>
        <div>{finite(car?.session?.timedLaps,0)} timed laps · {record?.runs?.length||0} runs</div>
      </div>
    </div>
    <div className="mt-1.5 grid grid-cols-3 gap-2">
      <StatBar label="Setup" title="Setup knowledge: how close the engineer's proposals get" value={record?.knowledge} tone="bg-violet-400"/>
      <StatBar label="Race runs" title="Race knowledge from long runs: how much of the setup gain holds in the race" value={record?.raceKnowledge} tone="bg-emerald-400"/>
      <StatBar label="Confidence" title="Driver confidence in the car: steadier, fewer mistakes" value={record?.confidence} tone="bg-amber-300"/>
    </div>
    <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_92px] items-center gap-2">
      <TyreGauge tyre={inGarage?null:car?.tyre}/>
      <StatBar label="Fuel" value={inGarage?0:Math.min(100,finite(car?.fuelKg,0)/1.2)} text={inGarage?"—":`${finite(car?.fuelKg,0).toFixed(1)} kg`} tone="bg-sky-400"/>
    </div>
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      {Object.values(PRACTICE_RUN_PROGRAMMES).map((row)=><Chip key={row.id} tone="cyan" disabled={!inGarage} active={programme===row.id}
        title={row.label} onClick={()=>onProgramme(car.carId,row.id)}>{PROGRAMME_SHORT[row.id]||row.label} {row.flyingLaps}L</Chip>)}
    </div>
    <div className="mt-1.5 flex gap-1">
      <ActionButton tone="green" disabled={!inGarage||!running} onClick={()=>onRelease(car.carId)}>Send out</ActionButton>
      <ActionButton disabled={inGarage||car?.session?.boxRequested} onClick={()=>onBox(car.carId)}>Box</ActionButton>
      <span className="flex-1"/>
      <ActionButton tone={garageOpen?"cyan":"slate"} onClick={()=>onGarage(car.carId)} title="Setup in the garage">Garage ▸</ActionButton>
    </div>
    {lastRun?<div className="mt-1.5 border-t border-white/10 pt-1 text-[10px] leading-snug text-slate-300">
      <span className="font-bold text-slate-100">{PROGRAMME_SHORT[lastRun.programme]||lastRun.programme} · {lastRun.timedLaps}L · setup {lastRun.quality}%</span>
      {" "}{lastRun.feedback.length?lastRun.feedback.map((text)=>`“${text}”`).join(" "):<span className="text-emerald-300">“The car feels good.”</span>}
    </div>:null}
  </HudPanel>;
}

function SetupDrawer({car,record,year,drivers,onSetup,onClose}){
  const inGarage=(car?.session?.phase||"garage")==="garage";
  const controls=setupControlsForYear(year);
  return <HudPanel className="w-[256px] p-2.5">
    <div className="mb-1.5 flex items-center justify-between">
      <div>
        <div className="text-[10px] font-black uppercase tracking-[0.14em] text-cyan-200">Garage · setup</div>
        <div className="text-[11px] font-bold text-slate-100">{driverName(drivers,car.driverId)}</div>
      </div>
      <Chip onClick={onClose}>✕</Chip>
    </div>
    {!inGarage?<div className="mb-1.5 rounded bg-amber-400/10 px-2 py-1 text-[9px] text-amber-200">Locked while the car is out. Changes are made in the garage.</div>:null}
    <ActionButton disabled={!inGarage} onClick={()=>onSetup(car.carId,{...record.proposal})}
      title={record?.runs?.length?"The engineer's setup from the driver's feedback on the last run":"The engineer's starting setup for this circuit"}>
      {record?.runs?.length?"Apply driver feedback":"Use engineer's proposal"}
    </ActionButton>
    {record?.runs?.length?<div className="mt-1 text-[9px] leading-snug text-slate-400">
      {record.runs.at(-1).feedback.length
        ?record.runs.at(-1).feedback.map((text)=>`“${text}”`).join(" ")
        :"“The car feels good.” Nothing the driver can feel to change."}
    </div>:null}
    <div className="mt-2">
      {controls.map((id)=>{
        const control=SETUP_CONTROLS[id];
        const value=finite(record?.values?.[id],50);
        const proposal=finite(record?.proposal?.[id],null);
        return <label key={id} className="mb-1 block">
          <div className="flex justify-between text-[9px] text-slate-300"><span>{control.label}</span><span className="font-mono text-slate-400">{value}{proposal!=null?` · eng. ${proposal}`:""}</span></div>
          <input type="range" min="0" max="100" step="1" value={value} disabled={!inGarage}
            onChange={(event)=>onSetup(car.carId,{...record.values,[id]:Number(event.target.value)})}
            className="w-full accent-cyan-300"/>
          <div className="flex justify-between text-[8px] text-slate-600"><span>{control.low}</span><span>{control.high}</span></div>
        </label>;
      })}
    </div>
  </HudPanel>;
}

const TOWER_MODES=[
  {id:"best",label:"Best",cells:(row)=>[
    {text:formatLap(row.bestLapMs),cls:row.sessionBest?"text-fuchsia-300":"text-slate-100"},
    {text:formatGapMs(row.gapMs),cls:"w-[58px] text-slate-400"},
  ]},
  {id:"sectors",label:"Sectors",cells:(row)=>[0,1,2].map((index)=>({
    text:row.bestSectors?.[index]==null?"—":(row.bestSectors[index]/1000).toFixed(2),
    cls:row.purpleSectors?.[index]?"text-fuchsia-300":"text-slate-400",
  }))},
  {id:"laps",label:"Laps",cells:(row)=>[
    {text:String(row.totalLaps??0),cls:"text-slate-300"},
    {text:PHASE_LABEL[row.phase]||row.phase,cls:"w-[66px] text-[8.5px] font-black tracking-[0.08em] "+(row.phase==="garage"?"text-slate-600":"text-cyan-300")},
  ]},
];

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
  const [towerMode,setTowerMode]=useState("best");
  const [garageCarId,setGarageCarId]=useState(null);
  const lastViewRef=useRef(0);

  useEffect(()=>{
    if(!sessionKey||!gs)return;
    try{
      let state=createPracticeSession(gs,{gp,sessionWeather:weekendWeatherSession(gs,"practice"),sessionId:sessionKey});
      const initial={};
      for(const car of state.cars){
        if(String(car.teamId)!==playerTeamId)continue;
        const record=initialPracticeRecord(state,car,{previous:weekend?.car_setups?.[car.driverId],seed:sessionKey,testKnowledge:weekendTrackTestKnowledge(gs)});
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
        bestLapMs:car.bestLapMs,technicalFeedback:finite(rating?.technical_feedback,60),
        engineerSkill:raceEngineerSkill(gs,car.driverId),seed:sessionKey,
      });
      changed=true;
    }
    if(changed){recordsRef.current=next;setRecords(next);}
  },[gs,sessionKey]);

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

  const purple=[0,1,2].map((index)=>{
    const values=rows.map((row)=>finite(row?.bestSectors?.[index],null)).filter((value)=>value!=null);
    return values.length?Math.min(...values):null;
  });
  const towerRows=rows.map((row)=>({
    ...row,
    key:row.carId,
    code:shortName(drivers,row.driverId),
    color:teamVisualPalette(teamBrands,row.teamId,year,teamName(teams,row.teamId)).primary,
    mine:String(row.teamId)===playerTeamId,
    muted:row.phase==="garage",
    sessionBest:row.bestLapMs!=null&&row.bestLapMs===sessionBest,
    purpleSectors:[0,1,2].map((index)=>row.bestSectors?.[index]!=null&&row.bestSectors[index]===purple[index]),
  }));
  const track=view?.track_state||{};
  const onTrackCount=(snapshot.cars||[]).filter(onTrack).length;
  const garageCar=playerCars.find((car)=>car.carId===garageCarId)||null;
  const card=(car)=>car?<PracticeCard car={car} record={records[car.carId]} drivers={drivers} running={running}
    programme={programmes[car.carId]||"setup"} onProgramme={setProgramme} onRelease={release} onBox={box}
    garageOpen={garageCarId===car.carId} onGarage={(id)=>setGarageCarId((value)=>value===id?null:id)}/>:null;

  return <SessionHud
    renderViewport={(hud)=><Suspense fallback={<div className="flex h-full items-center justify-center text-sm text-slate-500">Loading track…</div>}>
      {view&&<CanvasTrackViewport {...hud} view={view} cars={view.classification} paletteCars={paletteCars}
        trackLengthM={Math.max(1,finite(view.track_length_m,1))} drivers={drivers} teams={teams} teamBrands={teamBrands}
        selectedDriverId={selectedDriverId}
        onSelectDriver={(driverId)=>setSelectedCarId((snapshot.cars||[]).find((car)=>car.driverId===driverId)?.carId||null)}
        year={year} trackId={weekend?.track_id||gp?.track_id} playbackRunning={playing||simulating}
        playbackSpeed={simulating?60:speed} playerTeamId={playerTeamId}/>}
    </Suspense>}
    tower={<HudTower title="Practice" subtitle={session.chequeredAtMs!=null?"🏁":formatClock(remaining)}
      modes={TOWER_MODES} mode={towerMode} onMode={setTowerMode} rows={towerRows}
      selectedKey={selectedCarId} onSelect={(row)=>setSelectedCarId(row.carId)}/>}
    conditions={<HudConditions title="Conditions" items={[
      ["Air",Number.isFinite(Number(track.air_temp_c))?`${Number(track.air_temp_c).toFixed(0)}°C`:"—"],
      ["Track",Number.isFinite(Number(track.track_temp_c))?`${Number(track.track_temp_c).toFixed(0)}°C`:"—"],
      ["Rain",`${Math.round(Math.max(0,finite(track.rain_intensity,0))*100)}%`,finite(track.rain_intensity,0)>0.02?"text-sky-300":null],
      ["Wet",`${Math.round(Math.max(0,finite(track.track_wetness,0))*100)}%`],
      ["Grip",`${(finite(session.trackEvolution?.paceMultiplier,1)*100).toFixed(1)}%`],
      ["On track",String(onTrackCount)],
    ]}/>}
    drawer={garageCar?<SetupDrawer car={garageCar} record={records[garageCar.carId]} year={year} drivers={drivers}
      onSetup={changeSetup} onClose={()=>setGarageCarId(null)}/>:null}
    leftCard={card(playerCars[0])}
    rightCard={card(playerCars[1])}
    centre={<PlaybackBar playing={playing} onToggle={()=>setPlaying((value)=>!value)} speed={speed} speeds={SPEEDS}
      onSpeed={setSpeed} simulating={simulating} onSimulate={()=>{setPlaying(false);setSimulating(true);}} finished={finished}>
      <ActionButton tone={finished?"green":"slate"} onClick={confirm}>{finished?"Finish practice":"End practice"}</ActionButton>
    </PlaybackBar>}
  />;
}
