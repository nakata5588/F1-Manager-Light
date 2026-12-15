// src/race2/core/SessionSimulation.js
// Timed sessions (qualifying and practice) on the RW2 race core.
//
// Cars start in the garage and go out on runs: an out lap, one or more timed
// laps, then an in lap back to the garage. Lap speed comes from the same
// physical step as the race (car, driver, form, tyres, fuel), so a qualifying
// lap and a race lap share one pace model. Cars do not block each other; a car
// close behind another loses time in dirty air. Classification is by best
// lap. The session is deterministic for a given seed and command queue.

import { hashSeed } from "../../core/random.js";
import { trackSectorAtDistance, wrapTrackDistanceM } from "../track/TrackModel.js";
import { createRaceState, normalizeRaceStepMs } from "./RaceState.js";
import { advanceRaceCar } from "./RaceSimulation.js";
import {
  advanceRaceResources,
  freshRaceTyre,
  raceTrackTempC,
} from "./RaceResources.js";
import { RACE_ENGINE_MODES } from "./RaceDriverModes.js";

export const SESSION_STATE_KIND="timed_session";

// Pace on non-timed laps relative to a push lap.
export const SESSION_PHASE_PACE=Object.freeze({
  out:0.86,
  flying:1,
  // Aborted lap: the driver backs off to cool the tyres and tries again.
  cool:0.84,
  in:0.8,
});
// Track evolution: a green track is this much slower, recovering with rubber.
const TRACK_EVOLUTION_MAX_LOSS=0.009;
const TRACK_EVOLUTION_LAPS=140;
// A slow car moves off the racing line for a car on a timed lap.
const SLOW_CAR_LATERAL_OFFSET_M=1.6;
// Time from leaving the garage to joining the track at pit exit.
const PIT_EXIT_DELAY_MS=12000;
// After the flag, cars still out get this long to return.
const FLAG_GRACE_MS=6*60*1000;
// Engine push in a timed session: a qualifying engine runs hotter than in a
// race, so each push lap carries this multiple of a race lap's failure risk.
const SESSION_PUSH_FAILURE_FACTOR=3;

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
// Decimal rounding without string formatting (toFixed dominated step cost).
const ROUND_SCALE=[1,10,100,1000,1e4,1e5,1e6,1e7,1e8,1e9];
const roundTo=(value,digits)=>{
  const scale=ROUND_SCALE[digits]??10**digits;
  return Math.round(value*scale)/scale;
};
const round=(value,digits=3)=>roundTo(finite(value,0),digits);
const text=(value)=>String(value??"");
function unit(seed,key){
  let h=hashSeed(`${seed||"rw2"}::session::${key}`);
  h^=h>>>16;h=Math.imul(h,0x85ebca6b);
  h^=h>>>13;h=Math.imul(h,0xc2b2ae35);
  h^=h>>>16;
  return (h>>>0)/4294967296;
}

function pitGeometry(track){
  const lengthM=Math.max(1,finite(track?.lengthM,5000));
  const exitM=finite(track?.pitLane?.exitM,null);
  const entryM=finite(track?.pitLane?.entryM,null);
  return {
    lengthM,
    exitM:clamp(exitM??lengthM*0.04,0,lengthM-1),
    entryM:clamp(entryM??lengthM*0.97,1,lengthM),
  };
}

function trackEvolution(laps){
  const total=Math.max(0,finite(laps,0));
  return {
    laps:total,
    paceMultiplier:round(1-TRACK_EVOLUTION_MAX_LOSS*Math.exp(-total/TRACK_EVOLUTION_LAPS),6),
  };
}

/** Rough timed-lap estimate used for planning only (never for timing). */
export function sessionLapEstimateMs(track){
  const lengthM=Math.max(1,finite(track?.lengthM,5000));
  const year=finite(track?.year,1980);
  const averageKmh=year<1970?165:year<1990?185:200;
  return Math.round(lengthM/(averageKmh/3.6)*1000);
}

/**
 * Default run plan for a car. Qualifying: runs spread through the session,
 * the last one timed to start its flying laps before the flag. Single-lap
 * formats get one run with one timed lap.
 */
export function defaultSessionRunPlan({
  seed,carId,teamId,durationMs,lapEstimateMs,kind="qualifying",
  singleLap=false,lapAllowance=null,aiEngineModes=false,
}={}){
  const duration=Math.max(60000,finite(durationMs,3600000));
  const lapMs=Math.max(30000,finite(lapEstimateMs,90000));
  // AI teams turn the engine up for their qualifying attempt that counts:
  // the single lap, or the last run of the session.
  const qualifyingPush=aiEngineModes&&kind==="qualifying";
  if(singleLap){
    const order=unit(seed,`single:${carId}`);
    return [{releaseAtMs:Math.round(duration*0.05+order*duration*0.6),flyingLaps:1,fuelLaps:3,tyre:"new",
      ...(qualifyingPush?{engineMode:"push"}:{})}];
  }
  const flyingLaps=kind==="practice"?6:2;
  const runLaps=flyingLaps+2;
  const maxByTime=Math.max(1,Math.floor(duration/(runLaps*lapMs+PIT_EXIT_DELAY_MS+240000)));
  const maxByAllowance=lapAllowance?Math.max(1,Math.floor(lapAllowance/runLaps)):Infinity;
  const runs=Math.max(1,Math.min(4,maxByTime,maxByAllowance));
  // Teams lean towards the end, where the track is fastest.
  const teamBias=unit(seed,`team:${teamId}`)*0.08;
  const latestRelease=Math.max(0,duration-(flyingLaps+1.15)*lapMs-PIT_EXIT_DELAY_MS-20000);
  const firstRelease=Math.min(latestRelease,duration*(0.08+teamBias));
  const plan=[];
  for(let index=0;index<runs;index++){
    const share=runs===1?1:index/(runs-1);
    const jitter=(unit(seed,`run:${carId}:${index}`)-0.5)*lapMs*0.6;
    const release=runs===1
      ?latestRelease*(0.55+teamBias)
      :firstRelease+(latestRelease-firstRelease)*share+(index===runs-1?0:jitter);
    plan.push({
      releaseAtMs:Math.round(clamp(release,0,latestRelease)),
      flyingLaps,
      fuelLaps:runLaps+1,
      tyre:"new",
    });
  }
  plan.sort((a,b)=>a.releaseAtMs-b.releaseAtMs);
  if(qualifyingPush){
    plan.forEach((run,index)=>{run.engineMode=index===plan.length-1?"push":"normal";});
  }
  return plan;
}

/**
 * Over one lap, qualifying form counts: the driver's qualifying score and the
 * car's qualifying rating replace the race values for this session only.
 */
function sessionPerformance(car,kind){
  if(kind!=="qualifying")return car.performance;
  const carPerf=car.performance?.car||null;
  const driverPerf=car.performance?.driver||null;
  return {
    ...car.performance,
    car:carPerf?{...carPerf,race:finite(carPerf.qualifying,carPerf.race)}:carPerf,
    driver:driverPerf?{...driverPerf,raceScore:finite(driverPerf.qualifyingScore,driverPerf.raceScore)}:driverPerf,
  };
}

function initialSessionCar(car,{plan,geometry,kind}){
  return {
    ...car,
    performance:sessionPerformance(car,kind),
    gridLaneOffsetM:0,
    lateralOffsetM:0,
    // First run joins on lap 2 so standing-start logic never applies.
    absoluteDistanceM:geometry.lengthM+geometry.entryM,
    distanceAlongLapM:geometry.entryM,
    completedLaps:1,
    lap:2,
    speedMs:0,
    speedKmh:0,
    status:"running",
    lapTimes:[],
    bestLapMs:null,
    bestLapNumber:null,
    lastLapMs:null,
    sessionPaceMultiplier:1,
    pitState:{...(car?.pitState||{}),status:"garage"},
    session:{
      phase:"garage",
      plan:Array.isArray(plan)?plan.map((row)=>({...row})):[],
      runIndex:0,
      runsCompleted:0,
      flyingLapsDone:0,
      boxRequested:false,
      releaseRequested:false,
      exitAtMs:null,
      lapStartedAtMs:null,
      lapSectorStartMs:null,
      currentSectors:[],
      bestSectors:[null,null,null],
      timedLaps:0,
      totalLaps:0,
    },
  };
}

/**
 * Build a timed-session state from a RaceWeekendInput.
 * `kind` is "qualifying" or "practice"; `durationMs` is the session length.
 * `runPlans` (optional) maps carId -> run plan; others get the default plan.
 */
export function createSessionState(input,{
  kind="qualifying",
  sessionId=null,
  durationMs=3600000,
  stepMs=100,
  singleLap=false,
  lapAllowance=null,
  runPlans=null,
  initialTrackLaps=0,
  playerTeamId=null,
}={}){
  const raceState=createRaceState(input,{stepMs:normalizeRaceStepMs(stepMs)});
  const geometry=pitGeometry(raceState.track);
  const lapEstimateMs=sessionLapEstimateMs(raceState.track);
  const cars=raceState.cars.map((car)=>{
    const plan=runPlans?.[car.carId]??defaultSessionRunPlan({
      seed:raceState.seed,carId:car.carId,teamId:car.teamId,
      durationMs,lapEstimateMs,kind,singleLap,lapAllowance,
      aiEngineModes:playerTeamId==null||text(car.teamId)!==text(playerTeamId),
    });
    return initialSessionCar(car,{plan,geometry,kind});
  });
  return {
    ...raceState,
    kind:SESSION_STATE_KIND,
    status:"running",
    session:{
      ...raceState.session,
      type:kind,
      id:sessionId??kind,
      phase:"green",
      lapLimit:null,
      timeLimit:Math.max(60000,finite(durationMs,3600000)),
      singleLap:Boolean(singleLap),
      lapAllowance:lapAllowance==null?null:Math.max(1,Math.round(finite(lapAllowance,12))),
      chequeredAtMs:null,
      playerTeamId:playerTeamId==null?null:text(playerTeamId),
      lapEstimateMs,
      pit:geometry,
      trackEvolution:trackEvolution(initialTrackLaps),
      sessionBestLapMs:null,
      sessionBestCarId:null,
    },
    cars,
    classification:[],
    events:[],
    nextEventSequence:1,
  };
}

function currentRun(car){
  const plan=car?.session?.plan||[];
  return plan[car?.session?.runIndex??0]??null;
}

function isSlowPhase(car){
  const phase=car?.session?.phase;
  return phase==="out"||phase==="in"||phase==="cool";
}

function onTrack(car){
  return String(car?.pitState?.status??"track")==="track";
}

function laneOffsetFor(car){
  return isSlowPhase(car)?SLOW_CAR_LATERAL_OFFSET_M:0;
}

// Dirty air behind another car on track (gap in metres -> pace factor).
const DIRTY_AIR_RANGE_M=45;
const DIRTY_AIR_LOSS=0.008;
// A car on a slow lap ahead moves over, so it costs less.
const SLOW_CAR_LOSS=0.003;

function forwardGapM(lengthM,from,to){
  const gap=((to-from)%lengthM+lengthM)%lengthM;
  return gap;
}

/** Pace factor for each track car from the nearest car ahead of it. */
function sessionInterference(state,trackCars){
  const out=new Map();
  if(trackCars.length<2)return out;
  const lengthM=Math.max(1,finite(state?.track?.lengthM,5000));
  for(const car of trackCars){
    if(car.session?.phase!=="flying")continue;
    let nearest=null;
    for(const other of trackCars){
      if(other.carId===car.carId)continue;
      const gap=forwardGapM(lengthM,finite(car.distanceAlongLapM,0),finite(other.distanceAlongLapM,0));
      if(gap>0&&gap<DIRTY_AIR_RANGE_M&&(!nearest||gap<nearest.gap))nearest={gap,other};
    }
    if(!nearest)continue;
    const closeness=1-nearest.gap/DIRTY_AIR_RANGE_M;
    const loss=isSlowPhase(nearest.other)?SLOW_CAR_LOSS:DIRTY_AIR_LOSS;
    out.set(car.carId,1-loss*closeness);
  }
  return out;
}

// Traffic window: how far ahead / behind a car on track is looked at.
const TRAFFIC_AHEAD_S=6;
const TRAFFIC_BEHIND_S=4;

function sessionCarRef(car,gapS){
  return {carId:car.carId,driverId:car.driverId,teamId:car.teamId,
    phase:car.session?.phase??"garage",gapS:round(gapS,1)};
}

/**
 * Traffic around one car, for the pit wall.
 * On track: nearest car ahead and behind (seconds at the session's lap pace)
 * and whether the lap is clear. In the garage: how many cars will pass pit
 * exit around the time the car would join if sent out now.
 */
export function sessionTrafficReport(state,carId){
  const cars=state?.cars||[];
  const car=cars.find((row)=>text(row.carId)===text(carId));
  if(!car)return null;
  const lengthM=Math.max(1,finite(state?.track?.lengthM,5000));
  const lapMs=Math.max(20000,finite(state?.session?.lapEstimateMs,90000));
  const lapSpeedMs=lengthM/(lapMs/1000);
  const trackCars=cars.filter((row)=>row.carId!==car.carId&&onTrack(row));
  const phase=car.session?.phase??"garage";
  if(phase==="garage"||phase==="pit_exit"){
    const exitM=finite(state?.session?.pit?.exitM,0);
    const joinInS=phase==="pit_exit"
      ?Math.max(0,(finite(car.session?.exitAtMs,0)-finite(state?.simulationTimeMs,0))/1000)
      :PIT_EXIT_DELAY_MS/1000;
    const atExit=[];
    for(const other of trackCars){
      const speed=Math.max(lapSpeedMs*0.6,finite(other.speedMs,lapSpeedMs));
      const arrivalS=forwardGapM(lengthM,finite(other.distanceAlongLapM,0),exitM)/speed;
      if(Math.abs(arrivalS-joinInS)<=TRAFFIC_AHEAD_S)atExit.push(sessionCarRef(other,arrivalS-joinInS));
    }
    atExit.sort((a,b)=>Math.abs(a.gapS)-Math.abs(b.gapS));
    const flying=atExit.filter((row)=>row.phase==="flying").length;
    return {
      location:"garage",
      carsOnTrack:trackCars.length,
      atPitExit:atExit,
      level:flying>=2||atExit.length>=4?"heavy":atExit.length?"some":"clear",
    };
  }
  const position=finite(car.distanceAlongLapM,0);
  let ahead=null;
  let behind=null;
  for(const other of trackCars){
    const gapAheadS=forwardGapM(lengthM,position,finite(other.distanceAlongLapM,0))/lapSpeedMs;
    const gapBehindS=forwardGapM(lengthM,finite(other.distanceAlongLapM,0),position)/lapSpeedMs;
    if(gapAheadS>0&&gapAheadS<=TRAFFIC_AHEAD_S&&(!ahead||gapAheadS<ahead.gapS))ahead=sessionCarRef(other,gapAheadS);
    if(gapBehindS>0&&gapBehindS<=TRAFFIC_BEHIND_S&&(!behind||gapBehindS<behind.gapS))behind=sessionCarRef(other,gapBehindS);
  }
  // A slow car close ahead or a car on a push lap closing from behind is
  // what costs a flying lap.
  const blocking=ahead&&(ahead.gapS<2||(ahead.phase!=="flying"&&ahead.gapS<4));
  const closing=behind&&behind.phase==="flying"&&behind.gapS<2&&phase!=="flying";
  return {
    location:"track",
    carsOnTrack:trackCars.length+1,
    ahead,
    behind,
    // On the in lap traffic no longer matters.
    level:phase==="in"?"in_lap":blocking?"heavy":ahead||closing?"some":"clear",
  };
}

// AI in a timed session. Pit-wall habits, all deterministic:
// - hold the car in the garage while a car on a timed lap or a bunch of cars
//   is about to pass pit exit, in short steps, never past the last useful
//   release;
// - abort a timed lap that is clearly off the driver's best at a sector
//   line, when there is still time to cool the tyres and try again.
const AI_HOLD_STEP_MS=5000;
const AI_MAX_HOLD_MS=45000;
const AI_ABORT_SHARE=0.006;

function isAiSessionCar(state,car){
  const player=state?.session?.playerTeamId;
  return player==null||text(car?.teamId)!==text(player);
}

function latestUsefulReleaseMs(state,run){
  const timeLimit=finite(state?.session?.timeLimit,3600000);
  const lapMs=Math.max(20000,finite(state?.session?.lapEstimateMs,90000));
  const flyingLaps=Math.max(1,finite(run?.flyingLaps,1));
  return timeLimit-(flyingLaps+1.15)*lapMs-PIT_EXIT_DELAY_MS-20000;
}

function aiReleaseHold(state,car,nowMs){
  const session=car.session;
  if(session.phase!=="garage"||session.releaseRequested||session.engineFailure)return null;
  if(state.session.chequeredAtMs!=null)return null;
  const run=currentRun(car);
  if(!run||nowMs<finite(run.releaseAtMs,Infinity))return null;
  const held=finite(session.trafficHoldMs,0);
  if(held>=AI_MAX_HOLD_MS)return null;
  const nextRelease=nowMs+AI_HOLD_STEP_MS;
  if(nextRelease>latestUsefulReleaseMs(state,run))return null;
  const traffic=sessionTrafficReport(state,car.carId);
  const atExit=traffic?.atPitExit||[];
  // Joining just ahead of a car on a timed lap spoils both laps; a bunch of
  // cars at pit exit spoils the out lap.
  const flyingClose=atExit.some((row)=>row.phase==="flying"&&Math.abs(row.gapS)<3);
  const bunched=atExit.filter((row)=>Math.abs(row.gapS)<4).length>=2;
  if(traffic?.level!=="heavy"&&!flyingClose&&!bunched)return null;
  const plan=[...(session.plan||[])];
  plan[session.runIndex]={...run,releaseAtMs:nextRelease};
  return {
    car:{...car,session:{...session,plan,trafficHoldMs:held+AI_HOLD_STEP_MS}},
    event:held===0?{type:"session_traffic_hold",tick:state.tick,timeMs:nowMs,
      carIds:[car.carId],driverIds:[car.driverId],
      payload:{carsAtPitExit:(traffic.atPitExit||[]).length,run:session.runIndex+1}}:null,
  };
}

function aiLapAbort(state,car,nowMs){
  const session=car.session;
  if(session.phase!=="flying"||session.lapStartedAtMs==null)return null;
  if(state.session.singleLap||session.engineFailure)return null;
  const done=(session.currentSectors||[]).length;
  if(done<1||done>2)return null;
  const checkKey=`${session.lapStartedAtMs}:${done}`;
  if(session.aiAbortCheck===checkKey)return null;
  const checked={...car,session:{...session,aiAbortCheck:checkKey}};
  if(finite(session.runAborts,0)>=1)return {car:checked,event:null};
  const best=session.bestSectors||[];
  if(best.slice(0,done).some((value)=>value==null))return {car:checked,event:null};
  const lapMs=Math.max(20000,finite(state.session.lapEstimateMs,90000));
  const deltaMs=session.currentSectors.reduce((sum,value)=>sum+finite(value,0),0)
    -best.slice(0,done).reduce((sum,value)=>sum+finite(value,0),0);
  // Clever drivers spot a lost lap sooner.
  const intelligence=clamp(finite(car?.performance?.driver?.raceIntelligence,60),0,100);
  const threshold=lapMs*AI_ABORT_SHARE*(1.25-intelligence/200);
  if(deltaMs<=threshold)return {car:checked,event:null};
  // Another attempt must start before the flag: the rest of this lap at
  // cool-down pace, then the line.
  const restMs=lapMs*(1-done/3)/SESSION_PHASE_PACE.cool;
  const chequer=state.session.chequeredAtMs??finite(state.session.timeLimit,3600000);
  if(nowMs+restMs>=chequer-2000)return {car:checked,event:null};
  const allowance=state.session.lapAllowance;
  if(allowance!=null&&finite(session.totalLaps,0)+2>=allowance)return {car:checked,event:null};
  return {
    car:{...car,session:{...checked.session,phase:"cool",lapStartedAtMs:null,lapSectorStartMs:null,
      currentSectors:[],abortedLaps:finite(session.abortedLaps,0)+1,runAborts:finite(session.runAborts,0)+1}},
    event:{type:"session_lap_aborted",tick:state.tick,timeMs:nowMs,carIds:[car.carId],driverIds:[car.driverId],
      payload:{sector:done,deltaMs:round(deltaMs,0),ai:true}},
  };
}

// Out-lap spacing: a car preparing a timed lap backs off to open a gap to the
// car ahead (a slow car needs more room than one already on a push lap) and
// lets a car on a timed lap closing from behind go by.
const AI_GAP_SLOW_AHEAD_S=4.5;
const AI_GAP_FLYING_AHEAD_S=2.5;
const AI_SPACING_PACE=0.8;

/** Pace factor for an AI car on its out lap or cool-down lap (1 = no change). */
export function aiOutLapPaceFactor(state,car,trackCars,nowMs=finite(state?.simulationTimeMs,0)){
  const phase=car?.session?.phase;
  if((phase!=="out"&&phase!=="cool")||!isAiSessionCar(state,car))return 1;
  const lengthM=Math.max(1,finite(state?.track?.lengthM,5000));
  const lapMs=Math.max(20000,finite(state?.session?.lapEstimateMs,90000));
  const chequer=state?.session?.chequeredAtMs??finite(state?.session?.timeLimit,3600000);
  // No time to spare: the timed lap must start before the flag.
  const toLineM=lengthM-finite(car.distanceAlongLapM,0);
  const toLineMs=toLineM/lengthM*lapMs/SESSION_PHASE_PACE.out;
  if(nowMs+toLineMs*1.35>=chequer-5000)return 1;
  const lapSpeed=lengthM/(lapMs/1000);
  const position=finite(car.distanceAlongLapM,0);
  for(const other of trackCars){
    if(other.carId===car.carId)continue;
    const otherPhase=other.session?.phase;
    if(otherPhase==="in")continue;
    const aheadS=forwardGapM(lengthM,position,finite(other.distanceAlongLapM,0))/lapSpeed;
    const wanted=otherPhase==="flying"?AI_GAP_FLYING_AHEAD_S:AI_GAP_SLOW_AHEAD_S;
    if(aheadS>0&&aheadS<wanted)return AI_SPACING_PACE;
    const behindS=forwardGapM(lengthM,finite(other.distanceAlongLapM,0),position)/lapSpeed;
    if(otherPhase==="flying"&&behindS>0&&behindS<2)return AI_SPACING_PACE;
  }
  return 1;
}

/** AI pit-wall decisions for this step (garage holds and lap aborts). */
export function applySessionAI(state,nowMs=finite(state?.simulationTimeMs,0)){
  const events=[];
  let changed=false;
  const cars=(state?.cars||[]).map((car)=>{
    if(!isAiSessionCar(state,car))return car;
    const decision=aiReleaseHold(state,car,nowMs)??aiLapAbort(state,car,nowMs);
    if(!decision)return car;
    changed=true;
    if(decision.event)events.push(decision.event);
    return decision.car;
  });
  return {cars:changed?cars:state.cars,events};
}

function applySessionCommands(state){
  const queue=Array.isArray(state?.commandQueue)?state.commandQueue:[];
  if(!queue.length)return {cars:state.cars,commandQueue:[],events:[]};
  const byCar=new Map();
  for(const command of queue){
    const carId=text(command?.carId);
    if(!carId)continue;
    if(!byCar.has(carId))byCar.set(carId,[]);
    byCar.get(carId).push(command);
  }
  const events=[];
  const cars=state.cars.map((car)=>{
    const commands=byCar.get(text(car.carId));
    if(!commands)return car;
    let session={...car.session};
    let resources=car.resources||{};
    for(const command of commands){
      if(command.type==="session_release"&&session.phase==="garage"){
        session.releaseRequested=true;
        if(command.run){
          const plan=[...(session.plan||[])];
          plan[session.runIndex]={...(plan[session.runIndex]||{}),...command.run};
          session.plan=plan;
        }
      }else if(command.type==="session_box"){
        session.boxRequested=true;
      }else if(command.type==="session_abort"&&session.phase==="flying"){
        // Abandon the lap: no time, the rest of the lap is driven slowly and a
        // new timed lap starts at the line.
        session.phase="cool";
        session.lapStartedAtMs=null;
        session.lapSectorStartMs=null;
        session.currentSectors=[];
        session.abortedLaps=finite(session.abortedLaps,0)+1;
      }else if(command.type==="session_engine"){
        const engineMode=text(command.engineMode).toLowerCase();
        if(Object.hasOwn(RACE_ENGINE_MODES,engineMode)){
          resources={...resources,engineMode};
        }
      }else if(command.type==="session_plan"&&Array.isArray(command.runs)){
        const done=(session.plan||[]).slice(0,session.runIndex);
        session.plan=[...done,...command.runs.map((row)=>({...row}))];
      }
      events.push({type:"session_command",tick:state.tick,timeMs:state.simulationTimeMs,
        carIds:[car.carId],driverIds:[car.driverId],payload:{command:command.type}});
    }
    return {...car,session,resources};
  });
  return {cars,commandQueue:[],events};
}

/** Grippiest tyre suited to the track: dry when dry, wet/intermediate when wet. */
export function sessionTyreChoice(state,options){
  if(!Array.isArray(options)||!options.length)return null;
  const wetness=clamp(finite(state?.trackState?.wetness,0),0,1);
  const wanted=wetness>=0.55?"wet":wetness>=0.2?"intermediate":"dry";
  const category=(row)=>String(row?.category||"dry").toLowerCase();
  const pool=options.filter((row)=>category(row)===wanted);
  const fallback=wanted==="dry"?[]:options.filter((row)=>category(row)!=="dry");
  const candidates=pool.length?pool:fallback.length?fallback:options;
  return [...candidates].sort((a,b)=>
    finite(b?.grip_index,75)-finite(a?.grip_index,75)||text(a?.tyre_id).localeCompare(text(b?.tyre_id))
  )[0];
}

function releaseFromGarage(state,car,nowMs){
  const session=car.session;
  if(session.phase!=="garage")return car;
  if(state.session.chequeredAtMs!=null)return car;
  if(session.engineFailure)return car;
  const run=currentRun(car);
  if(!run)return car;
  if(!session.releaseRequested&&nowMs<finite(run.releaseAtMs,Infinity))return car;
  const resources=car.resources||{};
  const lengthKm=finite(state.track?.lengthM,5000)/1000;
  const burn=finite(resources.fuelBurnKgPerKm,0.6);
  const fuelKg=round(Math.max(2,finite(run.fuelLaps,4)*lengthKm*burn+finite(resources.fuelReserveKg,1.5)),3);
  let tyre=car.tyre;
  if(run.tyre!=="keep"){
    const options=Array.isArray(resources.availableTyres)?resources.availableTyres:[];
    const option=options.find((row)=>text(row.tyre_id)===text(run.tyreId))
      ??sessionTyreChoice(state,options)
      ??car.tyre;
    tyre=freshRaceTyre(option,{
      trackTempC:raceTrackTempC(state),
      tyreManagement:car.performance?.driver?.tyreManagement,
      stintNumber:session.runIndex+1,
    });
  }
  const engineMode=Object.hasOwn(RACE_ENGINE_MODES,text(run.engineMode))
    ?text(run.engineMode)
    :resources.engineMode;
  return {
    ...car,
    tyre,
    fuelKg,
    resources:engineMode?{...resources,engineMode}:resources,
    session:{...session,phase:"pit_exit",releaseRequested:false,boxRequested:false,
      exitAtMs:nowMs+PIT_EXIT_DELAY_MS,flyingLapsDone:0},
  };
}

function joinTrack(state,car,nowMs){
  const session=car.session;
  if(session.phase!=="pit_exit"||nowMs<finite(session.exitAtMs,Infinity))return car;
  const {lengthM,exitM}=state.session.pit;
  const previous=finite(car.absoluteDistanceM,lengthM);
  let absolute=Math.floor(previous/lengthM)*lengthM+exitM;
  if(absolute<=previous)absolute+=lengthM;
  const distanceAlongLapM=wrapTrackDistanceM(state.track,absolute)??exitM;
  const completedLaps=Math.floor(absolute/lengthM);
  return {
    ...car,
    absoluteDistanceM:round(absolute,6),
    distanceAlongLapM:round(distanceAlongLapM,6),
    completedLaps,
    lap:completedLaps+1,
    sector:trackSectorAtDistance(state.track,distanceAlongLapM)??1,
    speedMs:60/3.6,
    speedKmh:60,
    lateralOffsetM:SLOW_CAR_LATERAL_OFFSET_M,
    pitState:{...(car.pitState||{}),status:"track"},
    sessionPaceMultiplier:SESSION_PHASE_PACE.out,
    session:{...session,phase:"out",lapStartedAtMs:null,currentSectors:[]},
  };
}

function sectorEnds(state){
  const lengthM=Math.max(1,finite(state?.track?.lengthM,5000));
  const rows=Array.isArray(state?.track?.sectors)?state.track.sectors:[];
  const first=clamp(finite(rows.find((row)=>Number(row?.sector)===1)?.endM,lengthM/3),1,lengthM-2);
  const second=clamp(finite(rows.find((row)=>Number(row?.sector)===2)?.endM,lengthM*2/3),first+1,lengthM-1);
  return [first,second];
}

function crossingTimeMs(nowMs,stepMs,from,to,boundary){
  const span=to-from;
  if(span<=1e-9)return nowMs+stepMs;
  return nowMs+clamp((boundary-from)/span,0,1)*stepMs;
}

/**
 * Engine failure on a push lap (deterministic per car and lap). The lap that
 * was just completed still counts; the car limps back and takes no further
 * part in the session.
 */
function sessionPushFailure(state,car,session){
  if(String(car?.resources?.engineMode||"normal")!=="push")return false;
  if(session.phase!=="flying")return false;
  const raceFailure=clamp(finite(car?.reliability?.mechanicalFailureChance,0.15),0,0.6);
  const raceLaps=Math.max(20,finite(state?.track?.laps,50));
  const perLap=raceFailure/raceLaps*(RACE_ENGINE_MODES.push.failureMultiplier-1)*SESSION_PUSH_FAILURE_FACTOR;
  return unit(state.seed,`push_failure:${car.carId}:${session.totalLaps}`)<perLap;
}

/** Timing, run phases and garage returns after the physical step. */
function resolveSessionTiming(state,previousCars,cars,stepMs){
  const nowMs=finite(state.simulationTimeMs,0);
  const {lengthM,entryM}=state.session.pit;
  const [s1End,s2End]=sectorEnds(state);
  const chequered=state.session.chequeredAtMs;
  const previousById=new Map(previousCars.map((car)=>[car.carId,car]));
  const events=[];
  let newLaps=0;
  let sessionBest=finite(state.session.sessionBestLapMs,null);
  let sessionBestCarId=state.session.sessionBestCarId??null;

  const out=cars.map((car)=>{
    const previous=previousById.get(car.carId);
    if(!previous||!onTrack(previous)||!onTrack(car))return car;
    const from=finite(previous.absoluteDistanceM,0);
    const to=finite(car.absoluteDistanceM,from);
    if(to<=from)return car;
    let session={...car.session};
    let next={...car};

    // Sector boundaries inside the lap being driven (flying laps only).
    if(session.phase==="flying"&&session.lapStartedAtMs!=null){
      const lapBase=Math.floor(from/lengthM)*lengthM;
      for(const [index,end] of [[0,s1End],[1,s2End]]){
        const boundary=lapBase+end;
        if(from<boundary&&to>=boundary&&session.currentSectors.length===index){
          const at=crossingTimeMs(nowMs,stepMs,from,to,boundary);
          const startMs=index===0?session.lapStartedAtMs:session.lapSectorStartMs;
          session.currentSectors=[...session.currentSectors,round(at-startMs,3)];
          session.lapSectorStartMs=at;
        }
      }
    }

    const fromLap=Math.floor(from/lengthM),toLap=Math.floor(to/lengthM);
    if(toLap>fromLap){
      const boundary=toLap*lengthM;
      const at=crossingTimeMs(nowMs,stepMs,from,to,boundary);
      newLaps+=1;
      session.totalLaps=finite(session.totalLaps,0)+1;
      const flagOut=chequered!=null&&at>=chequered;
      const pushFailure=sessionPushFailure(state,next,session);
      if(session.phase==="flying"&&session.lapStartedAtMs!=null){
        const lapMs=round(at-session.lapStartedAtMs,3);
        const sectors=[...session.currentSectors];
        if(sectors.length===2)sectors.push(round(at-session.lapSectorStartMs,3));
        const lapNumber=session.timedLaps+1;
        session.timedLaps=lapNumber;
        session.flyingLapsDone=finite(session.flyingLapsDone,0)+1;
        const best=finite(next.bestLapMs,null);
        const personalBest=best==null||lapMs<best;
        next.lastLapMs=lapMs;
        next.lapTimes=[...(next.lapTimes||[]),{lap:lapNumber,timeMs:lapMs,sectors,
          completedAtMs:round(at,3),run:session.runIndex+1,tyre:next.tyre?.compound??null}];
        if(personalBest){
          next.bestLapMs=lapMs;
          next.bestLapNumber=lapNumber;
        }
        if(sectors.length===3){
          session.bestSectors=session.bestSectors.map((value,index)=>
            value==null||sectors[index]<value?sectors[index]:value);
        }
        if(sessionBest==null||lapMs<sessionBest){
          sessionBest=lapMs;
          sessionBestCarId=car.carId;
          events.push({type:"session_best_lap",tick:state.tick,timeMs:round(at,3),
            carIds:[car.carId],driverIds:[car.driverId],payload:{lapMs}});
        }else if(personalBest){
          events.push({type:"session_personal_best",tick:state.tick,timeMs:round(at,3),
            carIds:[car.carId],driverIds:[car.driverId],payload:{lapMs}});
        }
        const run=currentRun(next);
        const runDone=session.flyingLapsDone>=Math.max(1,finite(run?.flyingLaps,1));
        const allowanceDone=state.session.lapAllowance!=null&&
          session.totalLaps+1>=state.session.lapAllowance;
        if(pushFailure){
          session.phase="in";
          session.engineFailure=true;
          events.push({type:"session_engine_failure",tick:state.tick,timeMs:round(at,3),
            carIds:[car.carId],driverIds:[car.driverId],payload:{lap:lapNumber}});
        }else if(runDone||flagOut||session.boxRequested||allowanceDone){
          session.phase="in";
        }else{
          session.lapStartedAtMs=at;
          session.lapSectorStartMs=at;
          session.currentSectors=[];
        }
      }else if(session.phase==="out"||session.phase==="cool"){
        const allowanceDone=state.session.lapAllowance!=null&&
          session.totalLaps+1>=state.session.lapAllowance;
        if(flagOut||session.boxRequested||(session.phase==="cool"&&allowanceDone)){
          session.phase="in";
        }else{
          session.phase="flying";
          session.lapStartedAtMs=at;
          session.lapSectorStartMs=at;
          session.currentSectors=[];
        }
      }
    }

    // In lap: back to the garage at pit entry.
    if(session.phase==="in"){
      const entryBoundary=Math.floor(from/lengthM)*lengthM+entryM;
      const nextEntry=entryBoundary>from?entryBoundary:entryBoundary+lengthM;
      if(to>=nextEntry){
        const plan=session.plan||[];
        session={...session,phase:"garage",runIndex:session.runIndex+1,
          runsCompleted:finite(session.runsCompleted,0)+1,lapStartedAtMs:null,
          currentSectors:[],boxRequested:false,runAborts:0,trafficHoldMs:0};
        next={...next,speedMs:0,speedKmh:0,accelerationMs2:0,
          absoluteDistanceM:round(nextEntry,6),
          pitState:{...(next.pitState||{}),status:"garage"},battle:next.battle};
        if(session.runIndex>=plan.length)session.phase="garage";
      }
    }

    next.session=session;
    next.sessionPaceMultiplier=SESSION_PHASE_PACE[session.phase]??1;
    return next;
  });
  // Cars passing each other run side by side instead of through each other.
  const trackOut=out.filter(onTrack);
  for(const car of trackOut){
    let offset=laneOffsetFor(car);
    if(!isSlowPhase(car)){
      for(const other of trackOut){
        if(other.carId===car.carId)continue;
        const gap=forwardGapM(lengthM,finite(car.distanceAlongLapM,0),finite(other.distanceAlongLapM,0));
        const overlap=Math.min(gap,lengthM-gap);
        if(overlap<9&&!isSlowPhase(other)){
          offset=finite(car.speedMs,0)>=finite(other.speedMs,0)?-1.4:1.4;
          break;
        }
      }
    }
    car.lateralOffsetM=offset;
  }

  return {cars:out,events,newLaps,sessionBest,sessionBestCarId};
}

export function buildSessionClassification(state){
  const rows=(state?.cars||[]).map((car)=>({
    carId:car.carId,
    driverId:car.driverId,
    teamId:car.teamId,
    bestLapMs:finite(car.bestLapMs,null),
    lastLapMs:finite(car.lastLapMs,null),
    timedLaps:finite(car.session?.timedLaps,0),
    totalLaps:finite(car.session?.totalLaps,0),
    phase:car.session?.phase??"garage",
    bestSectors:car.session?.bestSectors??[null,null,null],
    runsCompleted:finite(car.session?.runsCompleted,0),
  }));
  rows.sort((a,b)=>{
    if(a.bestLapMs==null&&b.bestLapMs==null)return a.carId.localeCompare(b.carId);
    if(a.bestLapMs==null)return 1;
    if(b.bestLapMs==null)return -1;
    return a.bestLapMs-b.bestLapMs||a.carId.localeCompare(b.carId);
  });
  const leader=rows[0]?.bestLapMs??null;
  return rows.map((row,index)=>({
    ...row,
    position:index+1,
    gapMs:row.bestLapMs==null||leader==null?null:round(row.bestLapMs-leader,3),
    intervalMs:index===0||row.bestLapMs==null||rows[index-1].bestLapMs==null
      ?null
      :round(row.bestLapMs-rows[index-1].bestLapMs,3),
  }));
}

export function stepSessionState(state){
  if(!state||state.kind!==SESSION_STATE_KIND||state.status!=="running")return state;
  const stepMs=normalizeRaceStepMs(state?.session?.simulation?.stepMs);
  const nowMs=finite(state.simulationTimeMs,0);
  const timeLimit=finite(state.session.timeLimit,3600000);

  const ai=applySessionAI(state,nowMs);
  const commands=applySessionCommands(ai.cars===state.cars?state:{...state,cars:ai.cars});
  let cars=commands.cars
    .map((car)=>releaseFromGarage(state,car,nowMs))
    .map((car)=>joinTrack(state,car,nowMs));
  const working={...state,cars,commandQueue:commands.commandQueue};

  // No blocking in timed sessions: a faster car gets by (the other driver
  // lifts or moves over), but running close behind another car costs time in
  // dirty air. This keeps qualifying free of race-style trains.
  const trackCars=cars.filter(onTrack);
  const interference=sessionInterference(state,trackCars);
  const moved=cars.map((car)=>{
    if(!onTrack(car))return car;
    const phasePace=(SESSION_PHASE_PACE[car.session?.phase]??1)*aiOutLapPaceFactor(state,car,trackCars,nowMs);
    const factor=interference.get(car.carId)??1;
    const paced={...car,sessionPaceMultiplier:round(phasePace*factor,6)};
    return advanceRaceCar(working,paced,stepMs,{ignoreTraffic:true});
  });
  // Garage cars do not wear or cool tyres here: skip them (most of a session).
  const trackIds=new Set(trackCars.map((car)=>car.carId));
  const resourceInput=moved.filter((car)=>trackIds.has(car.carId));
  const resourceOutput=new Map(advanceRaceResources(
    {...working,cars:working.cars.filter((car)=>trackIds.has(car.carId))},
    resourceInput,{stepMs}
  ).map((car)=>[car.carId,car]));
  const resourced=moved.map((car)=>resourceOutput.get(car.carId)??car);
  const timing=resolveSessionTiming(working,cars,resourced,stepMs);

  const nextTime=nowMs+stepMs;
  const chequeredAtMs=state.session.chequeredAtMs??(nextTime>=timeLimit?timeLimit:null);
  const anyOut=timing.cars.some((car)=>car.session?.phase!=="garage");
  const finished=chequeredAtMs!=null&&(!anyOut||nextTime>=chequeredAtMs+FLAG_GRACE_MS);
  const evolution=trackEvolution(finite(state.session.trackEvolution?.laps,0)+timing.newLaps);

  const rawEvents=[...ai.events,...commands.events,...timing.events];
  if(state.session.chequeredAtMs==null&&chequeredAtMs!=null){
    rawEvents.push({type:"session_chequered_flag",tick:state.tick,timeMs:chequeredAtMs,carIds:[],driverIds:[],payload:{}});
  }
  const firstSequence=Math.max(1,Math.floor(finite(state.nextEventSequence,1)));
  const events=rawEvents.map((event,index)=>({
    id:`${state.weekendKey??"session"}:${state.session.id}:${firstSequence+index}`,
    sequence:firstSequence+index,
    ...event,
  }));

  const next={
    ...working,
    tick:Math.max(0,Math.floor(finite(state.tick,0)))+1,
    simulationTimeMs:nextTime,
    status:finished?"finished":"running",
    session:{
      ...state.session,
      phase:finished?"finished":chequeredAtMs!=null?"chequered":"green",
      chequeredAtMs,
      trackEvolution:evolution,
      sessionBestLapMs:timing.sessionBest,
      sessionBestCarId:timing.sessionBestCarId,
      clock:{
        ...(state.session.clock||{}),
        elapsedMs:nextTime,
        remainingMs:Math.max(0,timeLimit-nextTime),
      },
    },
    cars:finished
      ?timing.cars.map((car)=>({...car,session:{...car.session,phase:"garage"},
        pitState:{...(car.pitState||{}),status:"garage"},speedMs:0,speedKmh:0}))
      :timing.cars,
    events:[...(state.events||[]),...events],
    nextEventSequence:firstSequence+events.length,
  };
  return {...next,classification:buildSessionClassification(next)};
}

/** Run a session to its end (headless). `maxSteps` guards against loops. */
export function runSessionToEnd(state,{maxSteps=200000}={}){
  let next=state;
  for(let index=0;index<maxSteps&&next?.status==="running";index++){
    next=stepSessionState(next);
  }
  return next;
}

/** Set a car's engine mode at once (also while the session is paused). */
export function setSessionEngineMode(state,carId,engineModeInput){
  const engineMode=text(engineModeInput).toLowerCase();
  if(!state||state.kind!==SESSION_STATE_KIND||!Object.hasOwn(RACE_ENGINE_MODES,engineMode))return state;
  let changed=false;
  const cars=(state.cars||[]).map((car)=>{
    if(text(car.carId)!==text(carId)||car?.resources?.engineMode===engineMode)return car;
    changed=true;
    return {...car,resources:{...(car.resources||{}),engineMode}};
  });
  return changed?{...state,cars}:state;
}

/** Queue a session command (release, box, abort, plan) for the next step. */
export function queueSessionCommand(state,command){
  if(!state||state.kind!==SESSION_STATE_KIND)return state;
  return {...state,commandQueue:[...(state.commandQueue||[]),{...command}]};
}

/** Compact result rows for the weekend (qualifying / practice timesheet). */
export function sessionResults(state){
  return buildSessionClassification(state).map((row)=>({
    position:row.position,
    car_id:row.carId,
    driver_id:row.driverId,
    team_id:row.teamId,
    best_time_ms:row.bestLapMs,
    lap_time_ms:row.bestLapMs,
    gap_ms:row.gapMs,
    laps:row.totalLaps,
    timed_laps:row.timedLaps,
    best_sectors:row.bestSectors,
    session_key:state?.session?.id??null,
  }));
}
