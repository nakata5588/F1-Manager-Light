import test from "node:test";
import assert from "node:assert/strict";
import {
  SETUP_TRIMS,
  carSetupTrims,
  gridWithPitLaneStarts,
  parcFermeApplies,
  parcFermeStatus,
  setSetupTrim,
  setupTrimOffsets,
} from "../src/domain/parcFerme.js";
import { seasonRules } from "../src/domain/seasonRules.js";
import { buildRaceWeekendInput } from "../src/race2/adapters/GameStateInputAdapter.js";
import { createRaceState } from "../src/race2/core/RaceState.js";

const GRID=[
  {grid:1,qualifying_position:1,driver_id:"D1",team_id:"T1",status:"STARTER"},
  {grid:2,qualifying_position:2,driver_id:"D2",team_id:"T2",status:"STARTER"},
  {grid:3,qualifying_position:3,driver_id:"D3",team_id:"T1",status:"STARTER"},
];

function weekendGs({year=2005,phase="practice_complete",qualifyingDone=false}={}){
  return {
    activeYear:year,
    team:{team_id:"T1"},
    raceWeekendState:{
      key:`${year}_1_test`,
      year,
      phase,
      entrants:[
        {driver_id:"D1",team_id:"T1",status:"confirmed"},
        {driver_id:"D2",team_id:"T2",status:"confirmed"},
        {driver_id:"D3",team_id:"T1",status:"confirmed"},
      ],
      sessions:[
        {id:"practice",type:"practice",status:"completed"},
        {id:"qualifying",type:"qualifying",status:qualifyingDone?"completed":"scheduled"},
        {id:"race",type:"race",status:"scheduled"},
      ],
      startingGrid:qualifyingDone?{rows:GRID.map((row)=>({...row}))}:null,
      grid:qualifyingDone?GRID.map((row)=>({...row})):[],
    },
  };
}

test("parc fermé applies from 2003 and is part of the season rules",()=>{
  assert.equal(parcFermeApplies(2002),false);
  assert.equal(parcFermeApplies(2003),true);
  assert.equal(parcFermeApplies(2024),true);
  assert.equal(seasonRules({},1980).setup.parc_ferme,false);
  assert.equal(seasonRules({},2010).setup.parc_ferme,true);
});

test("trims trade one-lap pace against race pace; balanced is the reference",()=>{
  assert.deepEqual([SETUP_TRIMS.balanced.qualifying,SETUP_TRIMS.balanced.race],[0,0]);
  assert.ok(SETUP_TRIMS.qualifying.qualifying>0&&SETUP_TRIMS.qualifying.race<0);
  assert.ok(SETUP_TRIMS.race.qualifying<0&&SETUP_TRIMS.race.race>0);
});

test("before qualifying the player's trim is set for both sessions",()=>{
  const gs=setSetupTrim(weekendGs(),{driverId:"D1",trim:"qualifying"});
  assert.deepEqual(carSetupTrims(gs.raceWeekendState,"D1"),{qualifying:"qualifying",race:"qualifying",pit_lane_start:false});
  assert.deepEqual(setupTrimOffsets(gs,"D1"),{qualifying:SETUP_TRIMS.qualifying.qualifying,race:SETUP_TRIMS.qualifying.race});
  // Cars without a chosen trim (every rival) stay on the reference.
  assert.deepEqual(setupTrimOffsets(gs,"D2"),{qualifying:0,race:0});
  assert.equal(parcFermeStatus(gs,"D1").open,true);
});

test("rival cars, seasons without parc fermé and the race itself cannot be changed",()=>{
  const gs=weekendGs();
  assert.equal(setSetupTrim(gs,{driverId:"D2",trim:"race"}),gs,"rival car");
  const old=weekendGs({year:1998});
  assert.equal(setSetupTrim(old,{driverId:"D1",trim:"race"}),old,"no parc fermé in 1998");
  assert.deepEqual(setupTrimOffsets({...old,raceWeekendState:{...old.raceWeekendState,setup_trims:{D1:{qualifying:"qualifying",race:"race"}}}},"D1"),{qualifying:0,race:0});
  const race=weekendGs({phase:"race",qualifyingDone:true});
  assert.equal(setSetupTrim(race,{driverId:"D1",trim:"race"}),race,"race under way");
  const between=weekendGs({phase:"qualifying_wait",qualifyingDone:true});
  assert.equal(setSetupTrim(between,{driverId:"D1",trim:"race"}),between,"sealed after qualifying, before the grid");
});

test("breaking parc fermé after qualifying means a pit-lane start, and can be undone",()=>{
  let gs=setSetupTrim(weekendGs(),{driverId:"D1",trim:"qualifying"});
  gs={...gs,raceWeekendState:{...weekendGs({phase:"grid_ready",qualifyingDone:true}).raceWeekendState,setup_trims:gs.raceWeekendState.setup_trims}};
  const broken=setSetupTrim(gs,{driverId:"D1",trim:"race"});
  const rows=broken.raceWeekendState.startingGrid.rows;
  assert.deepEqual(rows.map((row)=>row.driver_id),["D2","D3","D1"]);
  assert.deepEqual(rows.map((row)=>row.grid),[1,2,3]);
  assert.equal(rows[2].pit_lane_start,true);
  assert.equal(rows[2].qualifying_position,1);
  assert.deepEqual(broken.raceWeekendState.grid,rows);
  assert.deepEqual(broken.raceWeekendState.startingGrid.pit_lane_starts,["D1"]);
  // Qualifying pace keeps the sealed trim; the race gets the new one.
  assert.deepEqual(setupTrimOffsets(broken,"D1"),{qualifying:SETUP_TRIMS.qualifying.qualifying,race:SETUP_TRIMS.race.race});

  const restored=setSetupTrim(broken,{driverId:"D1",trim:"qualifying"});
  assert.deepEqual(restored.raceWeekendState.startingGrid.rows.map((row)=>row.driver_id),["D1","D2","D3"]);
  assert.equal(restored.raceWeekendState.startingGrid.rows[0].pit_lane_start,undefined);
  assert.equal(restored.raceWeekendState.startingGrid.rows_before_parc_ferme,undefined);
  assert.deepEqual(restored.raceWeekendState.startingGrid.pit_lane_starts,[]);
});

test("pit-lane starters go behind the grid in qualifying order",()=>{
  const rows=gridWithPitLaneStarts(GRID,["D2","D1"]);
  assert.deepEqual(rows.map((row)=>[row.driver_id,row.grid,Boolean(row.pit_lane_start)]),[["D3",1,false],["D1",2,true],["D2",3,true]]);
});

function raceFixture(year){
  return {
    saveMeta:{seed:"parc-ferme"},
    activeYear:year,
    currentRound:0,
    team:{team_id:"T1"},
    drivers:[{driver_id:"D1",display_name:"Driver One"},{driver_id:"D2",display_name:"Driver Two"}],
    driverRatings:[{driver_id:"D1",pace:80},{driver_id:"D2",pace:80}],
    garage:{cars:[{id:"car_1",kind:"race",componentCondition:{engine:94}}]},
    aiTechnicalWorld:{version:1,teams:{T2:{garage:{cars:[{id:"ai_T2_car_1",kind:"race",componentCondition:{engine:94}}]}}}},
    raceEntryState:{entries:[
      {driver_id:"D1",team_id:"T1",car_id:"car_1",status:"confirmed"},
      {driver_id:"D2",team_id:"T2",car_id:"ai_T2_car_1",status:"confirmed"},
    ]},
    raceWeekendState:{
      engine_version:"rw2",key:`${year}_1_test`,year,roundIndex:0,round:1,phase:"grid_ready",
      gp_id:"test_gp",gp_name:"Test Grand Prix",track_id:"test_track",raceDate:`${year}-05-18`,
      entrants:[
        {driver_id:"D1",team_id:"T1",car_id:"car_1",status:"confirmed"},
        {driver_id:"D2",team_id:"T2",car_id:"ai_T2_car_1",status:"confirmed"},
      ],
      sessions:[{id:"qualifying",type:"qualifying",status:"completed"}],
      qualifying_rule_snapshot:{strategy:"best_time"},
      race_strategy:{rules_snapshot:{refuelling_allowed:false},track_snapshot:{track_id:"test_track",laps:60,length_m:5000},weather_snapshot:{state:"SUNNY",wet_race:false}},
      startingGrid:{rows:[{grid:1,driver_id:"D1",team_id:"T1"},{grid:2,driver_id:"D2",team_id:"T2"}]},
      setup_trims:{D1:{qualifying:"qualifying",race:"qualifying"}},
    },
  };
}

test("the race input carries the trim and the pit-lane start into the race",()=>{
  const gp={gp_id:"test_gp",gp_name:"Test Grand Prix",track_id:"test_track",race_date:"2005-05-18"};
  const sealed=raceFixture(2005);
  const reference={...sealed,raceWeekendState:{...sealed.raceWeekendState,setup_trims:{}}};
  const base=buildRaceWeekendInput(reference,{gp}).cars.find((car)=>car.driverId==="D1").performance;
  const trimmed=buildRaceWeekendInput(sealed,{gp}).cars.find((car)=>car.driverId==="D1").performance;
  assert.ok(Math.abs(trimmed.qualifying-base.qualifying-SETUP_TRIMS.qualifying.qualifying)<1e-9);
  assert.ok(Math.abs(trimmed.race-base.race-SETUP_TRIMS.qualifying.race)<1e-9);

  const broken=setSetupTrim(sealed,{driverId:"D1",trim:"race"});
  const state=createRaceState(buildRaceWeekendInput(broken,{gp}));
  const d1=state.cars.find((car)=>car.driverId==="D1");
  const d2=state.cars.find((car)=>car.driverId==="D2");
  assert.equal(d1.gridPosition,2);
  assert.equal(d2.gridPosition,1);
  assert.ok(Math.abs(d1.performance.car.race-base.race-SETUP_TRIMS.race.race)<1e-9);

  // 1990: no parc fermé, the trim has no effect.
  const old=raceFixture(1990);
  const oldGp={...gp,race_date:"1990-05-18"};
  const oldBase=buildRaceWeekendInput({...old,raceWeekendState:{...old.raceWeekendState,setup_trims:{}}},{gp:oldGp}).cars.find((car)=>car.driverId==="D1").performance;
  const oldTrim=buildRaceWeekendInput(old,{gp:oldGp}).cars.find((car)=>car.driverId==="D1").performance;
  assert.equal(oldTrim.qualifying,oldBase.qualifying);
  assert.equal(oldTrim.race,oldBase.race);
});

test("the quick-simulated (score model) qualifying also uses the trim",async()=>{
  const { combinedQualifyingPerformance, combinedRacePerformance }=await import("../src/domain/driverPerformance.js");
  const base=weekendGs({phase:"practice_complete"});
  const trimmed=setSetupTrim(base,{driverId:"D1",trim:"qualifying"});
  const args=(gs)=>({gs,driver:{driver_id:"D1"},rating:{pace:80},teamId:"T1"});
  const q0=combinedQualifyingPerformance(args(base)),q1=combinedQualifyingPerformance(args(trimmed));
  const r0=combinedRacePerformance(args(base)),r1=combinedRacePerformance(args(trimmed));
  assert.ok(Math.abs(q1-q0-SETUP_TRIMS.qualifying.qualifying*0.53)<1e-9,`${q1-q0}`);
  assert.ok(Math.abs(r1-r0-SETUP_TRIMS.qualifying.race*0.48)<1e-9,`${r1-r0}`);
});
