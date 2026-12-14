import test from "node:test";
import assert from "node:assert/strict";

import { racePenaltyRulesForYear } from "../src/domain/racePenaltyRules.js";
import { buildRaceClassification } from "../src/race2/core/RaceClassification.js";
import { raceJumpStart } from "../src/race2/core/RaceDriverForm.js";
import { racePenaltySummary, resolveRacePenalties } from "../src/race2/core/RacePenalties.js";
import { createRaceState } from "../src/race2/core/RaceState.js";
import { advanceRaceState, startRaceState } from "../src/race2/core/RaceSimulation.js";
import { presentCanonicalRaceEvent } from "../src/race2/presentation/RaceEventPresenter.js";

function input({year=2000,laps=4,seed="penalties"}={}){
  const entries=[1,2].map((n)=>({driverId:`D${n}`,teamId:`T${n}`,carId:`C${n}`,status:"confirmed"}));
  const tyres=[{tyre_id:"hard",supplier:"Test",compound_name:"Hard",category:"dry",grip_index:76,wear_rate:0.014,warmup_time_s:3.0}];
  return {
    schemaVersion:9,engineVersion:"rw2",weekendKey:"penalties",seed,year,entries,
    drivers:entries.map((entry)=>({driverId:entry.driverId,teamId:entry.teamId,ratings:{},
      performance:{raceScore:80,conditionModifier:0,overtaking:75,defending:75,mistakePropensity:15,raceIntelligence:75,aggression:45,tyreManagement:70}})),
    cars:entries.map((entry)=>({carId:entry.carId,driverId:entry.driverId,teamId:entry.teamId,state:{componentCondition:{engine:100}},
      resourceSetup:{strategy:{startTyreId:"hard",nextTyreId:"hard",paceMode:"balanced",fuelPlan:"balanced",pitPlan:"no_stop",plannedStopLap:null,aiControlled:false},
        pitCrew:{avg_time_s:2.2,consistency:90,error_rate:0.005,execution_variance_s:0,fatigue:0},tyres},
      performance:{overall:80,qualifying:80,race:80,reliability:99,chassis:80,power:80}})),
    rules:{race:{refuelling_allowed:false},penalties:racePenaltyRulesForYear(year)},
    startingGrid:entries.map((entry,index)=>({grid:index+1,driver_id:entry.driverId,team_id:entry.teamId})),
    weather:{state:"SUNNY",avg_temp_c:22,track_temp_c:34},
    track:{schemaVersion:2,trackId:"pen-test",year,lengthM:1000,laps,traits:{tyreWear:50,pitLaneLossS:8},
      startFinish:{progress:0,distanceM:0},
      sectors:[{id:"sector_1",sector:1,startM:0,endM:333,lengthM:333},{id:"sector_2",sector:2,startM:333,endM:666,lengthM:333},{id:"sector_3",sector:3,startM:666,endM:1000,lengthM:334}],
      speedProfile:{source:"neutral",detailed:false,sampleSpacingM:1000,windowM:null,samples:[{distanceM:0,severity:0}]},
      pitLane:{available:true,entryProgress:0.9,exitProgress:0.1,entryM:900,exitM:100,points:[]}},
  };
}

test("penalty rules follow the era",()=>{
  const r1980=racePenaltyRulesForYear(1980);
  assert.deepEqual(Object.keys(r1980),["jump_start"],"1980: only false starts are sanctioned");
  assert.equal(r1980.jump_start.type,"time");
  assert.equal(r1980.jump_start.valueS,60);
  const r2000=racePenaltyRulesForYear(2000);
  assert.equal(r2000.pit_speeding.type,"drive_through");
  assert.equal(r2000.causing_collision,undefined);
  const r2020=racePenaltyRulesForYear(2020);
  assert.equal(r2020.causing_collision.type,"time");
  assert.equal(r2020.unsafe_release.valueS,10);
  // Old data rows without an offence field are matched by rule id.
  const legacy=racePenaltyRulesForYear(1985,[{rule_id:"pen_speeding_pit",year_from:1980,year_to:2024,type:"drive_through",value:1,during:"race"}]);
  assert.equal(legacy.pit_speeding.type,"drive_through");
});

test("a time penalty moves a finisher behind a car that crossed the line later",()=>{
  const state={track:{lengthM:1000},cars:[
    {carId:"A",status:"finished",absoluteDistanceM:4000,finishTimeMs:100000,penaltyState:{timeMs:10000}},
    {carId:"B",status:"finished",absoluteDistanceM:4000,finishTimeMs:105000},
    {carId:"C",status:"finished",absoluteDistanceM:3000,finishTimeMs:101000},
  ]};
  const rows=buildRaceClassification(state);
  assert.deepEqual(rows.map((row)=>row.carId),["B","A","C"],"a lapped car stays behind");
  assert.equal(rows[1].gapToLeaderMs,5000);
  assert.equal(rows[1].finishTimeMs,110000);
  assert.equal(rows[1].penaltyTimeMs,10000);
});

test("stewards decide investigations: time penalties, drive-throughs and conversion at the flag",()=>{
  const state={seed:"s",tick:50,simulationTimeMs:200000,track:{year:2020,lengthM:1000,traits:{pitLaneLossS:20}},
    penaltyRules:racePenaltyRulesForYear(2020)};
  const investigation=(offence,guilty=true)=>({id:`${offence}:x`,offence,openedAtMs:0,decideAtMs:1000,lap:3,guilty});
  const cars=[
    {carId:"A",driverId:"DA",status:"running",lap:5,absoluteDistanceM:4500,penaltyState:{timeMs:0,investigations:[investigation("unsafe_release")],history:[]}},
    {carId:"B",driverId:"DB",status:"running",lap:5,absoluteDistanceM:4400,penaltyState:{timeMs:0,investigations:[investigation("pit_speeding")],history:[]}},
    {carId:"C",driverId:"DC",status:"running",lap:5,absoluteDistanceM:4300,penaltyState:{timeMs:0,investigations:[investigation("causing_collision",false)],history:[]}},
    {carId:"D",driverId:"DD",status:"finished",lap:10,absoluteDistanceM:10000,penaltyState:{timeMs:0,pendingDriveThrough:{offence:"pit_speeding"},investigations:[],
      history:[{id:"p",offence:"pit_speeding",type:"drive_through",status:"pending",addedMs:0}]}},
  ];
  const out=resolveRacePenalties(state,cars,[]);
  const byId=Object.fromEntries(out.cars.map((car)=>[car.carId,car]));
  assert.equal(byId.A.penaltyState.timeMs,10000);
  assert.equal(byId.B.penaltyState.pendingDriveThrough.offence,"pit_speeding");
  assert.ok(byId.B.penaltyState.pendingDriveThrough.notBeforeAbsoluteM>4400);
  assert.equal(byId.C.penaltyState.timeMs,0);
  assert.equal(byId.D.penaltyState.timeMs,20000,"an owed drive-through becomes the pit-lane loss");
  assert.equal(racePenaltySummary(byId.D).penalties[0].status,"converted");
  const types=out.events.map((row)=>row.type).sort();
  assert.deepEqual(types,["penalty_issued","penalty_issued","penalty_issued","penalty_no_action"]);
  const issued=out.events.find((row)=>row.carIds[0]==="A");
  assert.match(presentCanonicalRaceEvent(issued,{}).text,/10-second time penalty for unsafe release/);
});

test("a contact opens a collision investigation on the attacker only when the era sanctions it",()=>{
  const contact={type:"contact",carIds:["A","B"],driverIds:["DA","DB"],payload:{attemptId:"att-1"}};
  const cars=[
    {carId:"A",driverId:"DA",status:"running",lap:4,absoluteDistanceM:3500,performance:{driver:{aggression:80}}},
    {carId:"B",driverId:"DB",status:"running",lap:4,absoluteDistanceM:3490},
  ];
  const modern=resolveRacePenalties({seed:"s",tick:10,simulationTimeMs:50000,track:{year:2020,lengthM:1000},penaltyRules:racePenaltyRulesForYear(2020)},cars,[contact]);
  assert.equal(modern.cars[0].penaltyState.investigations.length,1);
  assert.equal(modern.cars[1].penaltyState,undefined);
  assert.equal(modern.events[0].type,"penalty_investigation");
  const classic=resolveRacePenalties({seed:"s",tick:10,simulationTimeMs:50000,track:{year:1980,lengthM:1000},penaltyRules:racePenaltyRulesForYear(1980)},cars,[contact]);
  assert.equal(classic.events.length,0);
});

test("a false start is investigated on the first race step",()=>{
  const state={seed:"",tick:0,simulationTimeMs:0,track:{year:1980,lengthM:1000},penaltyRules:racePenaltyRulesForYear(1980)};
  let found=null;
  for(let n=0;n<5000&&!found;n+=1){
    const seeded={...state,seed:`js-${n}`};
    const car={carId:"A",driverId:"DA",status:"running",lap:1,performance:{driver:{aggression:70}}};
    if(raceJumpStart(seeded,car))found={seeded,car};
  }
  assert.ok(found,"some seed produces a false start");
  const out=resolveRacePenalties(found.seeded,[found.car],[]);
  assert.equal(out.cars[0].penaltyState.investigations[0].offence,"jump_start");
  const later=resolveRacePenalties({...found.seeded,tick:1},[{...found.car,carId:"B"}],[]);
  assert.equal(later.events.length,0,"only judged at the start");
});

test("a drive-through is served through the pit lane without counting as a stop",()=>{
  let state=startRaceState(createRaceState(input(),{stepMs:100}));
  state={...state,cars:state.cars.map((car)=>car.carId==="C1"
    ?{...car,penaltyState:{timeMs:0,pendingDriveThrough:{offence:"pit_speeding",ruleId:"pen_speeding_pit",issuedLap:1,notBeforeAbsoluteM:0},
      investigations:[],history:[{id:"x",offence:"pit_speeding",type:"drive_through",status:"pending",addedMs:0}]}}
    :car)};
  state=advanceRaceState(state,{steps:4000});
  assert.equal(state.status,"finished");
  const served=state.events.filter((row)=>row.type==="penalty_served");
  assert.equal(served.length,1);
  assert.equal(served[0].carIds[0],"C1");
  assert.ok(state.events.some((row)=>row.type==="pit_entry"&&row.payload?.driveThrough));
  assert.ok(!state.events.some((row)=>row.type==="pit_service_completed"&&row.carIds[0]==="C1"));
  const c1=state.cars.find((car)=>car.carId==="C1");
  assert.equal(c1.pitState.history.length,0,"not a pit stop");
  assert.equal(c1.penaltyState.pendingDriveThrough,null);
  assert.equal(c1.penaltyState.history[0].status,"served");
  assert.equal(c1.penaltyState.timeMs,0);
  assert.equal(state.classification[0].carId,"C2","the penalised car loses the lead");
});
