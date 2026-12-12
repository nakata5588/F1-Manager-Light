import test from "node:test";
import assert from "node:assert/strict";
import { raceAIDecision, applyRaceAIManagement } from "../src/race2/core/RaceAIManager.js";
import { raceFuelBurnMultiplier } from "../src/race2/core/RaceResources.js";
import { raceStrategyRulesForYear } from "../src/engine/RaceStrategyEngine.js";

const car=(over={})=>({
  carId:"c1",completedLaps:10,fuelKg:100,
  tyre:{condition:80},
  reliability:{mechanicalFailureChance:0.1},
  performance:{driver:{aggression:60,raceIntelligence:60}},
  resources:{paceMode:"balanced",engineMode:"normal",fuelBurnKgPerKm:0.5,strategy:{aiControlled:true}},
  commands:{},
  ...over,
});

test("AI attacks a close car ahead and defends a close car behind",()=>{
  const chase=raceAIDecision({car:car(),lapsLeft:15,margin:1.2,gapAheadMs:600,gapBehindMs:3000});
  assert.equal(chase.paceMode,"attack");
  assert.equal(chase.battleMode,"attack");
  assert.equal(chase.engineMode,"push");
  const hold=raceAIDecision({car:car(),lapsLeft:30,margin:1.2,gapAheadMs:5000,gapBehindMs:500});
  assert.equal(hold.battleMode,"defend");
  assert.equal(hold.engineMode,"normal");
});

test("AI saves fuel and tyres when short",()=>{
  const fuel=raceAIDecision({car:car(),lapsLeft:20,margin:0.95,gapAheadMs:500,gapBehindMs:null});
  assert.equal(fuel.paceMode,"conserve");
  assert.equal(fuel.engineMode,"save");
  const tyres=raceAIDecision({car:car({tyre:{condition:20}}),lapsLeft:25,margin:1.2,gapAheadMs:null,gapBehindMs:null});
  assert.equal(tyres.paceMode,"conserve");
});

test("AI goes neutral under safety car",()=>{
  const d=raceAIDecision({car:car(),lapsLeft:10,margin:1.2,gapAheadMs:300,gapBehindMs:300,control:"SAFETY_CAR"});
  assert.deepEqual([d.paceMode,d.engineMode,d.battleMode],["balanced","normal","normal"]);
});

test("AI manager leaves player cars alone and acts once per lap",()=>{
  const state={track:{lengthM:5000,laps:50},session:{lapLimit:50},classification:[
    {carId:"c1",intervalMs:0,lapsBehind:0},{carId:"p1",intervalMs:400,lapsBehind:0},
  ]};
  const player=car({carId:"p1",resources:{...car().resources,strategy:{aiControlled:false}}});
  const out=applyRaceAIManagement(state,[car(),player]);
  assert.equal(out[1],player);
  assert.equal(out[0].aiManager.lap,10);
  assert.equal(out[0].commands.battleMode,"defend");
  assert.equal(applyRaceAIManagement(state,out),out);
});

test("engine fuel efficiency and driver fuel management change the burn",()=>{
  const good=raceFuelBurnMultiplier({performance:{fuelEfficiency:95}},{performance:{fuelManagement:90}});
  const poor=raceFuelBurnMultiplier({performance:{fuelEfficiency:55}},{performance:{fuelManagement:30}});
  assert.ok(good<1&&poor>1);
  assert.equal(raceFuelBurnMultiplier({},{}),1);
});

test("season rules table overrides refuelling only when set",()=>{
  assert.equal(raceStrategyRulesForYear(1980,{rules:[{year:1980,refueling_allowed:null}]}).refuelling_allowed,false);
  const on=raceStrategyRulesForYear(1980,{rules:[{year:1980,refueling_allowed:true}]});
  assert.equal(on.refuelling_allowed,true);
  assert.equal(on.rules_source,"season_rules");
});
