import test from "node:test";
import assert from "node:assert/strict";

import {
  createSessionState,
  defaultSessionRunPlan,
  queueSessionCommand,
  runSessionToEnd,
  sessionResults,
  sessionTrafficReport,
  sessionTyreChoice,
  stepSessionState,
} from "../src/race2/core/SessionSimulation.js";
import { historicalQualifyingFormat, qualifyingSessionLengthMs, sessionLengthMs } from "../src/domain/qualifyingFormats.js";
import { resolveQualifyingRules } from "../src/engine/QualifyingRulesEngine.js";

function input({cars=[[80,80],[80,80],[70,70]],lengthM=2000}={}){
  const ids=cars.map((_,index)=>index+1);
  return {
    schemaVersion:4,
    engineVersion:"rw2",
    weekendKey:"session-test",
    seed:"session-test",
    year:1980,
    entries:ids.map((id)=>({driverId:`D${id}`,teamId:`T${id}`,carId:`C${id}`,status:"confirmed"})),
    drivers:cars.map(([,driver],index)=>({
      driverId:`D${index+1}`,teamId:`T${index+1}`,
      performance:{raceScore:driver,qualifyingScore:driver,conditionModifier:0,consistency:80,mistakePropensity:0},
    })),
    cars:cars.map(([car],index)=>({
      carId:`C${index+1}`,driverId:`D${index+1}`,teamId:`T${index+1}`,
      performance:{overall:car,qualifying:car,race:car,reliability:90,chassis:car,power:car},
      state:{componentCondition:{engine:100}},
      resourceSetup:{tyres:[
        {tyre_id:"wet",category:"wet",grip_index:60},
        {tyre_id:"hard",category:"dry",grip_index:72},
        {tyre_id:"soft",category:"dry",grip_index:80},
      ]},
    })),
    startingGrid:[],
    track:{
      schemaVersion:2,trackId:"test",year:1980,lengthM,laps:10,
      startFinish:{progress:0,distanceM:0},
      sectors:[
        {id:"sector_1",sector:1,startM:0,endM:lengthM/3,lengthM:lengthM/3},
        {id:"sector_2",sector:2,startM:lengthM/3,endM:lengthM*2/3,lengthM:lengthM/3},
        {id:"sector_3",sector:3,startM:lengthM*2/3,endM:lengthM,lengthM:lengthM/3},
      ],
      speedProfile:{source:"neutral",detailed:false,sampleSpacingM:1000,windowM:null,samples:[{distanceM:0,severity:0}]},
    },
  };
}

const run=(options={},inputOptions={})=>runSessionToEnd(createSessionState(input(inputOptions),{
  kind:"qualifying",durationMs:10*60000,...options,
}));

test("a qualifying session runs to the flag and every car sets a time",()=>{
  const state=run();
  assert.equal(state.status,"finished");
  const results=sessionResults(state);
  assert.equal(results.length,3);
  assert.ok(results.every((row)=>Number.isFinite(row.best_time_ms)&&row.best_time_ms>0));
  for(let index=1;index<results.length;index++){
    assert.ok(results[index].best_time_ms>=results[index-1].best_time_ms);
  }
  assert.ok(state.cars.every((car)=>car.session.phase==="garage"));
});

test("the faster car qualifies ahead on the same pace model as the race",()=>{
  const results=sessionResults(run());
  assert.equal(results.at(-1).driver_id,"D3","the 70-rated car is slowest");
  assert.ok(results.at(-1).gap_ms>200);
});

test("out and in laps are not timed; timed laps follow the run plan",()=>{
  const plan=[{releaseAtMs:0,flyingLaps:2,fuelLaps:5,tyre:"new"}];
  const state=run({runPlans:{C1:plan,C2:plan,C3:plan}});
  for(const car of state.cars){
    assert.equal(car.session.timedLaps,2);
    assert.equal(car.session.totalLaps,3,"out lap + 2 timed laps cross the line; the in lap ends at pit entry");
    assert.equal(car.lapTimes.length,2);
    assert.ok(car.lapTimes.every((lap)=>lap.sectors.length===3));
  }
});

test("single-lap format gives one timed lap per car",()=>{
  const state=run({singleLap:true});
  assert.ok(state.cars.every((car)=>car.session.timedLaps===1));
});

test("lap allowance caps the laps a car may run",()=>{
  const state=run({lapAllowance:6,durationMs:30*60000});
  assert.ok(state.cars.every((car)=>car.session.totalLaps<=6));
});

test("no car leaves the garage after the chequered flag",()=>{
  const late=[{releaseAtMs:9.9*60000,flyingLaps:3,fuelLaps:5,tyre:"new"}];
  let state=createSessionState(input(),{kind:"qualifying",durationMs:10*60000,
    runPlans:{C1:late,C2:late,C3:late}});
  state=runSessionToEnd(state);
  assert.ok(state.cars.every((car)=>car.session.timedLaps<=1),"only a lap started before the flag counts");
});

test("box command ends a run after the current lap",()=>{
  const plan=[{releaseAtMs:0,flyingLaps:6,fuelLaps:9,tyre:"new"}];
  let state=createSessionState(input(),{kind:"qualifying",durationMs:10*60000,runPlans:{C1:plan,C2:plan,C3:plan}});
  while(state.status==="running"&&!(state.cars[0].session.timedLaps>=1))state=stepSessionState(state);
  state=queueSessionCommand(state,{type:"session_box",carId:"C1"});
  state=runSessionToEnd(state);
  const c1=state.cars.find((car)=>car.carId==="C1");
  const c2=state.cars.find((car)=>car.carId==="C2");
  assert.ok(c1.session.timedLaps<=2);
  assert.ok(c2.session.timedLaps>c1.session.timedLaps);
});

test("sessions are deterministic",()=>{
  assert.deepEqual(sessionResults(run()),sessionResults(run()));
});

test("the track gets faster as rubber goes down",()=>{
  const state=run({durationMs:20*60000});
  assert.ok(state.session.trackEvolution.paceMultiplier>0.991);
  assert.ok(state.session.trackEvolution.laps>0);
});

test("tyre choice follows the conditions",()=>{
  const options=input().cars[0].resourceSetup.tyres;
  assert.equal(sessionTyreChoice({trackState:{wetness:0}},options).tyre_id,"soft");
  assert.equal(sessionTyreChoice({trackState:{wetness:0.8}},options).tyre_id,"wet");
});

test("default plans fit inside the session and get the timed laps done before the flag",()=>{
  const plan=defaultSessionRunPlan({seed:"s",carId:"C1",teamId:"T1",durationMs:3600000,lapEstimateMs:90000});
  assert.ok(plan.length>=2);
  const last=plan.at(-1);
  assert.ok(last.releaseAtMs+12000+(last.flyingLaps+1)*90000<=3600000);
});

test("historical formats follow the era",()=>{
  assert.equal(historicalQualifyingFormat(1985).strategy,"best_time_across_sessions");
  assert.equal(historicalQualifyingFormat(1985).session_count,2);
  assert.equal(historicalQualifyingFormat(1994).lap_allowance,12);
  assert.equal(historicalQualifyingFormat(1999).session_count,1);
  assert.equal(historicalQualifyingFormat(2004).single_lap,true);
  const knockout=historicalQualifyingFormat(2010);
  assert.equal(knockout.strategy,"knockout");
  assert.deepEqual(knockout.session_lengths_min,[20,15,10]);
  assert.deepEqual(knockout.session_advance_counts,[17,10]);
  assert.equal(qualifyingSessionLengthMs(knockout,3),10*60000);
  assert.equal(sessionLengthMs("1h"),3600000);
});

test("era formats limit the grid: 24 starters to 1981, 26 from 1982",()=>{
  assert.equal(historicalQualifyingFormat(1960).max_starters,undefined);
  assert.equal(historicalQualifyingFormat(1975).max_starters,24);
  assert.equal(historicalQualifyingFormat(1981).max_starters,24);
  assert.equal(historicalQualifyingFormat(1982).max_starters,26);
  assert.equal(historicalQualifyingFormat(1995).max_starters,26);
  assert.equal(historicalQualifyingFormat(2020).max_starters,26);
  assert.equal(resolveQualifyingRules({activeYear:1981},{}).max_starters,24);
});

test("a year outside the season's explicit rule uses its era format",()=>{
  const rule1980={rule_id:"qual_1980",year_from:1980,year_to:1980,strategy:"best_time_across_sessions",session_count:2,session_length:"1h",max_starters:24};
  const kept=resolveQualifyingRules({qualifyingRules:{...rule1980,year:1980},activeYear:1980},{});
  assert.equal(kept.rule_id,"qual_1980");
  assert.equal(kept.max_starters,24);
  const era=resolveQualifyingRules({qualifyingRules:{...rule1980,year:2000},activeYear:2000},{});
  assert.equal(era.strategy,"single_session");
  assert.equal(era.lap_allowance,12);
});

test("timed-session rows replace score-model qualifying only when every entrant has a time",async()=>{
  const {qualifyingRowsFromSession}=await import("../src/race2/session/QualifyingSessionEngine.js");
  const rows=[
    {pos:1,driver:{driver_id:"D1"},performance:80,lap_time_ms:80000},
    {pos:2,driver:{driver_id:"D2"},performance:79,lap_time_ms:80500},
  ];
  const session=[
    {driver_id:"D2",best_time_ms:79000,laps:8},
    {driver_id:"D1",best_time_ms:79400,laps:8},
  ];
  const replaced=qualifyingRowsFromSession(rows,session);
  assert.deepEqual(replaced.map((row)=>row.driver.driver_id),["D2","D1"]);
  assert.equal(replaced[0].pos,1);
  assert.equal(replaced[0].lap_time_ms,79000);
  assert.equal(qualifyingRowsFromSession(rows,[session[0]]),rows,"partial session keeps the score model");
});

// RW72: qualifying controls (tyre per run, engine mode, abort lap, traffic).
function soloRun(run,{each=null,cars}={}){
  let state=createSessionState(input(cars?{cars}:{}),{kind:"qualifying",durationMs:20*60000});
  for(const car of state.cars)state=queueSessionCommand(state,{type:"session_plan",carId:car.carId,runs:[]});
  state=queueSessionCommand(state,{type:"session_release",carId:"C1",run});
  for(let index=0;index<12000&&state.status==="running";index++){
    if(each)state=each(state,index);
    state=stepSessionState(state);
    const car=state.cars.find((row)=>row.carId==="C1");
    if(index>200&&car.session.phase==="garage")break;
  }
  return state.cars.find((row)=>row.carId==="C1");
}

test("RW72 a run can choose its tyre compound",()=>{
  const hard=soloRun({flyingLaps:1,fuelLaps:3,tyre:"new",tyreId:"hard"});
  const soft=soloRun({flyingLaps:1,fuelLaps:3,tyre:"new",tyreId:"soft"});
  assert.equal(hard.tyre.tyre_id??hard.tyre.tyreId??hard.tyre.id,"hard");
  assert.ok(soft.bestLapMs<hard.bestLapMs);
});

test("RW72 engine push is faster over a lap than the normal mode",()=>{
  const normal=soloRun({flyingLaps:1,fuelLaps:3,tyre:"new"});
  const push=soloRun({flyingLaps:1,fuelLaps:3,tyre:"new",engineMode:"push"});
  assert.equal(push.resources.engineMode,"push");
  assert.ok(push.bestLapMs<normal.bestLapMs);
});

test("RW72 abort lap: no time for the lap, a cool-down lap, then a new timed lap",()=>{
  let sent=false;
  const car=soloRun({flyingLaps:1,fuelLaps:5,tyre:"new"},{each:(state)=>{
    const c1=state.cars.find((row)=>row.carId==="C1");
    if(!sent&&c1.session.phase==="flying"&&c1.session.currentSectors.length===1){
      sent=true;
      return queueSessionCommand(state,{type:"session_abort",carId:"C1"});
    }
    return state;
  }});
  assert.equal(car.session.abortedLaps,1);
  assert.equal(car.lapTimes.length,1);
  // Out lap, aborted lap (rest driven slowly), timed lap.
  assert.equal(car.session.totalLaps,3);
});

test("RW72 traffic report: garage window at pit exit and gaps on track",()=>{
  let state=createSessionState(input(),{kind:"qualifying",durationMs:20*60000});
  for(let index=0;index<1500;index++)state=stepSessionState(state);
  for(const car of state.cars){
    const report=sessionTrafficReport(state,car.carId);
    assert.ok(report);
    if(car.session.phase==="garage")assert.equal(report.location,"garage");
    else if(car.session.phase!=="pit_exit"){
      assert.equal(report.location,"track");
      assert.ok(["clear","some","heavy","in_lap"].includes(report.level));
    }
  }
  assert.equal(sessionTrafficReport(state,"nope"),null);
});
