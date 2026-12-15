import test from "node:test";
import assert from "node:assert/strict";

import {
  aiOutLapPaceFactor,
  applySessionAI,
  createSessionState,
} from "../src/race2/core/SessionSimulation.js";
import { aiPitTactic } from "../src/race2/core/RacePitStrategy.js";

function input(){
  const ids=[1,2,3];
  const lengthM=4000;
  return {
    schemaVersion:4,engineVersion:"rw2",weekendKey:"ai-quali",seed:"ai-quali",year:1990,
    entries:ids.map((id)=>({driverId:`D${id}`,teamId:`T${id}`,carId:`C${id}`,status:"confirmed"})),
    drivers:ids.map((id)=>({driverId:`D${id}`,teamId:`T${id}`,
      performance:{raceScore:80,qualifyingScore:80,conditionModifier:0,consistency:80,mistakePropensity:0,raceIntelligence:60}})),
    cars:ids.map((id)=>({carId:`C${id}`,driverId:`D${id}`,teamId:`T${id}`,
      performance:{overall:80,qualifying:80,race:80,reliability:90,chassis:80,power:80},
      state:{componentCondition:{engine:100}},
      resourceSetup:{tyres:[{tyre_id:"soft",category:"dry",grip_index:80}]}})),
    startingGrid:[],
    track:{schemaVersion:2,trackId:"test",year:1990,lengthM,laps:10,startFinish:{progress:0,distanceM:0},
      sectors:[1,2,3].map((sector)=>({id:`sector_${sector}`,sector,startM:(sector-1)*lengthM/3,endM:sector*lengthM/3,lengthM:lengthM/3})),
      speedProfile:{source:"neutral",detailed:false,sampleSpacingM:1000,windowM:null,samples:[{distanceM:0,severity:0}]}},
  };
}

function session(options={}){
  return createSessionState(input(),{kind:"qualifying",durationMs:60*60000,...options});
}
const lapSpeed=(state)=>state.track.lengthM/(state.session.lapEstimateMs/1000);
function withCar(state,carId,patch){
  return {...state,cars:state.cars.map((car)=>car.carId===carId?patch(car):car)};
}
function onTrack(car,{phase,distanceM,speedMs}){
  return {...car,distanceAlongLapM:distanceM,speedMs,pitState:{...car.pitState,status:"track"},
    session:{...car.session,phase}};
}

test("AI holds the car in the garage while a car on a timed lap passes pit exit",()=>{
  let state=session();
  state={...state,simulationTimeMs:10*60000};
  const exitM=state.session.pit.exitM;
  const speed=lapSpeed(state);
  // C2 on a timed lap reaches pit exit about when C1 would join (12 s).
  const at=((exitM-12*speed)%state.track.lengthM+state.track.lengthM)%state.track.lengthM;
  state=withCar(state,"C2",(car)=>onTrack(car,{phase:"flying",distanceM:at,speedMs:speed}));
  state=withCar(state,"C1",(car)=>({...car,session:{...car.session,
    plan:[{releaseAtMs:9*60000,flyingLaps:2,fuelLaps:4,tyre:"new"}],runIndex:0}}));
  const held=applySessionAI(state);
  const c1=held.cars.find((car)=>car.carId==="C1");
  assert.equal(c1.session.plan[0].releaseAtMs,10*60000+5000);
  assert.equal(c1.session.trafficHoldMs,5000);
  assert.ok(held.events.some((event)=>event.type==="session_traffic_hold"));

  // The player's own car is never held by the AI.
  const player=applySessionAI({...state,session:{...state.session,playerTeamId:"T1"}});
  assert.equal(player.cars.find((car)=>car.carId==="C1").session.plan[0].releaseAtMs,9*60000);

  // No hold past the last release that still leaves time for the run.
  const late=applySessionAI({...state,simulationTimeMs:57*60000});
  assert.equal(late.cars.find((car)=>car.carId==="C1").session.trafficHoldMs??0,0);
});

test("AI aborts a timed lap that is clearly off its best at a sector line",()=>{
  let state=session();
  state={...state,simulationTimeMs:20*60000};
  const flying=(sectors)=>withCar(state,"C1",(car)=>({...onTrack(car,{phase:"flying",distanceM:1500,speedMs:50}),
    session:{...car.session,phase:"flying",lapStartedAtMs:19.8*60000,lapSectorStartMs:19.9*60000,
      currentSectors:sectors,bestSectors:[20000,20000,20000],totalLaps:4}}));
  const slow=applySessionAI(flying([21200]));
  const c1=slow.cars.find((car)=>car.carId==="C1");
  assert.equal(c1.session.phase,"cool");
  assert.equal(c1.session.abortedLaps,1);
  assert.ok(slow.events.some((event)=>event.type==="session_lap_aborted"));

  const close=applySessionAI(flying([20150]));
  assert.equal(close.cars.find((car)=>car.carId==="C1").session.phase,"flying");

  // Near the flag there is no time for another attempt: keep the lap.
  const late=applySessionAI({...flying([21200]),simulationTimeMs:59.5*60000});
  assert.equal(late.cars.find((car)=>car.carId==="C1").session.phase,"flying");

  // Single-lap formats never abort.
  const single=applySessionAI({...flying([21200]),session:{...state.session,singleLap:true}});
  assert.equal(single.cars.find((car)=>car.carId==="C1").session.phase,"flying");
});

test("AI opens a gap on its out lap and lets a car on a timed lap through",()=>{
  let state=session();
  state={...state,simulationTimeMs:10*60000};
  const speed=lapSpeed(state);
  state=withCar(state,"C1",(car)=>onTrack(car,{phase:"out",distanceM:1000,speedMs:speed*0.86}));
  const cars=()=>state.cars.filter((car)=>car.pitState?.status==="track");
  const c1=()=>state.cars.find((car)=>car.carId==="C1");
  assert.equal(aiOutLapPaceFactor(state,c1(),cars()),1,"clear track: no change");
  // A slow car 2 s ahead.
  state=withCar(state,"C2",(car)=>onTrack(car,{phase:"out",distanceM:1000+2*speed,speedMs:speed*0.86}));
  assert.ok(aiOutLapPaceFactor(state,c1(),cars())<1);
  // A car on a timed lap 3 s ahead is far enough.
  state=withCar(state,"C2",(car)=>onTrack(car,{phase:"flying",distanceM:1000+3*speed,speedMs:speed}));
  assert.equal(aiOutLapPaceFactor(state,c1(),cars()),1);
  // A car on a timed lap 1 s behind: let it through.
  state=withCar(state,"C2",(car)=>onTrack(car,{phase:"flying",distanceM:1000-speed,speedMs:speed}));
  assert.ok(aiOutLapPaceFactor(state,c1(),cars())<1);
  // Not for the player's car.
  const player={...state,session:{...state.session,playerTeamId:"T1"}};
  assert.equal(aiOutLapPaceFactor(player,c1(),cars()),1);
});

// Race: undercut, cover and traffic from the real gaps.
function raceState(year=2000){
  return {track:{year,lengthM:5000,laps:60,pitLane:{entryM:4900,exitM:100}},session:{lapLimit:60},raceControlState:{mode:"GREEN"}};
}
function raceCar(id,{distance,condition=55,history=[],driver={aggression:60,raceIntelligence:70}}={}){
  return {carId:id,absoluteDistanceM:distance,lap:Math.floor(distance/5000)+1,tyre:{condition},
    pitState:{history},resources:{strategy:{aiControlled:true}},performance:{driver}};
}
const OWN=20*5000+100;

test("AI undercuts the car just ahead when its own stop is close",()=>{
  const state=raceState();
  const car=raceCar("A",{distance:OWN});
  const ahead=raceCar("B",{distance:OWN+30});
  const carsById=new Map([["A",car],["B",ahead]]);
  const forecasts=new Map([["B",{pit_window:{recommended_lap:23}}]]);
  const forecast={pit_window:{recommended_lap:23},pit_reason:"degradation",ahead_car_id:"B",gap_ahead_ms:500,pit_rejoin_traffic_count:0};
  const tactic=aiPitTactic(state,car,forecast,{carsById,forecasts,referenceSpeedMs:55});
  assert.equal(tactic?.reason,"undercut");
  assert.equal(tactic.lap,21);
  assert.equal(tactic.target,"B");
  // Too far ahead: no undercut.
  assert.equal(aiPitTactic(state,car,{...forecast,gap_ahead_ms:4000},{carsById,forecasts,referenceSpeedMs:55}),null);
  // The rival is not due to stop.
  assert.equal(aiPitTactic(state,car,forecast,{carsById,forecasts:new Map(),referenceSpeedMs:55}),null);
  // Eras without strategic stops (1980) do not play the undercut.
  assert.equal(aiPitTactic(raceState(1980),car,forecast,{carsById,forecasts,referenceSpeedMs:55}),null);
  // Not under the Safety Car, and not for the player.
  assert.equal(aiPitTactic({...state,raceControlState:{mode:"SAFETY_CAR"}},car,forecast,{carsById,forecasts,referenceSpeedMs:55}),null);
  const player={...car,resources:{strategy:{aiControlled:false}}};
  assert.equal(aiPitTactic(state,player,forecast,{carsById,forecasts,referenceSpeedMs:55}),null);
});

test("AI covers a rival from behind that has just stopped",()=>{
  const state=raceState();
  const car=raceCar("A",{distance:OWN});
  const rival=raceCar("C",{distance:OWN-25*55-60,condition:100,history:[{lap:21,lossMs:25000}]});
  const carsById=new Map([["A",car],["C",rival]]);
  const forecast={pit_window:{recommended_lap:24},pit_reason:"degradation",pit_rejoin_traffic_count:0};
  const tactic=aiPitTactic(state,car,forecast,{carsById,forecasts:new Map(),referenceSpeedMs:55});
  assert.equal(tactic?.reason,"cover");
  assert.equal(tactic.lap,21);
  // A rival that stopped far behind is no threat.
  const far=new Map([["A",car],["C",{...rival,absoluteDistanceM:OWN-25*55-2000}]]);
  assert.equal(aiPitTactic(state,car,forecast,{carsById:far,forecasts:new Map(),referenceSpeedMs:55}),null);
});

test("AI stays out a lap rather than rejoin in a group, and keeps the decision",()=>{
  const state=raceState();
  const car=raceCar("A",{distance:OWN});
  const forecast={pit_window:{recommended_lap:21},pit_reason:"degradation",pit_rejoin_traffic_count:3};
  const tactic=aiPitTactic(state,car,forecast,{carsById:new Map([["A",car]]),referenceSpeedMs:55});
  assert.equal(tactic?.reason,"traffic");
  assert.equal(tactic.lap,22);
  // Worn tyres: stop anyway.
  assert.equal(aiPitTactic(state,{...car,tyre:{condition:30}},forecast,{carsById:new Map(),referenceSpeedMs:55}),null);
  // The decision holds on later steps until the stop is made.
  const remembered={...car,resources:{strategy:{aiControlled:true,pitTactic:tactic}}};
  assert.deepEqual(aiPitTactic(state,remembered,{...forecast,pit_rejoin_traffic_count:0},{carsById:new Map(),referenceSpeedMs:55}),tactic);
  // After a stop the old decision no longer applies.
  const stopped={...remembered,pitState:{history:[{lap:22,lossMs:24000}]}};
  assert.notDeepEqual(aiPitTactic(state,stopped,{...forecast,pit_rejoin_traffic_count:0},{carsById:new Map(),referenceSpeedMs:55}),tactic);
});
