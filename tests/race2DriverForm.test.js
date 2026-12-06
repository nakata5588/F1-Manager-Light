import test from "node:test";
import assert from "node:assert/strict";
import {
  raceConsistencyLoss,
  raceMistakeProbability,
  raceMistakeActive,
  raceWetSkillGain,
  raceLaunchAccelerationMultiplier,
  raceLaunchReactionMs,
} from "../src/race2/core/RaceDriverForm.js";
import { raceBattleContactProbability } from "../src/race2/core/RacePassingSimple.js";
import { raceLaunchLanesSeparate } from "../src/race2/core/RaceTraffic.js";

const car=(driver={},extra={})=>({carId:"C1",lap:5,completedLaps:4,distanceAlongLapM:0,
  absoluteDistanceM:20000,gridStartOffsetM:0,performance:{driver:{raceScore:75,...driver}},...extra});
const dry={seed:"form",track:{lengthM:4000},simulationTimeMs:600000};
const wet={...dry,trackState:{wetness:0.8}};
const mean=(fn)=>{let total=0;for(let lap=2;lap<400;lap++)total+=fn(lap);return total/398;};

test("low consistency loses more time per lap on average",()=>{
  const loss=(consistency)=>mean(lap=>raceConsistencyLoss(dry,car({consistency},{lap})));
  assert.ok(loss(50)>loss(90)*1.5);
  assert.ok(loss(90)>0);
});

test("mistakes grow with propensity, battle pressure and a wet track",()=>{
  const calm=raceMistakeProbability(dry,car({mistakePropensity:20,pressureHandling:60}));
  const prone=raceMistakeProbability(dry,car({mistakePropensity:40,pressureHandling:60}));
  const pressured=raceMistakeProbability(dry,car({mistakePropensity:20,pressureHandling:60},{battle:{phase:"side_by_side"}}));
  const coolUnderPressure=raceMistakeProbability(dry,car({mistakePropensity:20,pressureHandling:95},{battle:{phase:"side_by_side"}}));
  const rain=raceMistakeProbability(wet,car({mistakePropensity:20,pressureHandling:60,wetSkill:50}));
  assert.ok(prone>calm);
  assert.ok(pressured>calm&&pressured>coolUnderPressure);
  assert.ok(rain>calm);
});

test("a mistake is a short, deterministic window on the lap",()=>{
  const prone=car({mistakePropensity:100,pressureHandling:0},{battle:{phase:"side_by_side"}});
  let active=0;
  for(let d=0;d<4000;d+=10)if(raceMistakeActive(dry,{...prone,lap:7,distanceAlongLapM:d}))active+=10;
  assert.ok(active<=150,"window length");
  for(let d=0;d<4000;d+=10){
    const c={...prone,lap:7,distanceAlongLapM:d};
    assert.equal(raceMistakeActive(dry,c),raceMistakeActive(dry,c));
  }
});

test("wet skill only matters on a wet track",()=>{
  assert.equal(raceWetSkillGain(dry,car({wetSkill:95})),0);
  assert.ok(raceWetSkillGain(wet,car({wetSkill:95}))>0);
  assert.ok(raceWetSkillGain(wet,car({wetSkill:40}))<0);
});

test("start launch: reaction at the lights and stronger acceleration for good starters",()=>{
  const onGrid=(startLaunch,simulationTimeMs)=>raceLaunchAccelerationMultiplier(
    {seed:"form",simulationTimeMs},car({startLaunch},{lap:1,completedLaps:0,absoluteDistanceM:-30,gridStartOffsetM:-30}));
  assert.equal(onGrid(80,0),0,"held for the reaction time");
  const moving=(startLaunch)=>raceLaunchAccelerationMultiplier({seed:"form",simulationTimeMs:4000},
    car({startLaunch},{lap:1,completedLaps:0,absoluteDistanceM:10,gridStartOffsetM:-30}));
  assert.ok(moving(95)>moving(45));
  const s={seed:"form"};
  assert.ok(raceLaunchReactionMs(s,car({startLaunch:95}))<raceLaunchReactionMs(s,car({startLaunch:40}))+700);
  assert.equal(raceLaunchAccelerationMultiplier({seed:"form",simulationTimeMs:60000},car({startLaunch:95})),1);
});

test("grid columns are separate lanes only on a real standing start",()=>{
  const a={carId:"A",gridLaneOffsetM:2,gridStartOffsetM:0,absoluteDistanceM:40,completedLaps:0};
  const b={carId:"B",gridLaneOffsetM:-2,gridStartOffsetM:-10,absoluteDistanceM:35,completedLaps:0};
  assert.equal(raceLaunchLanesSeparate({simulationTimeMs:5000},a,b),true);
  assert.equal(raceLaunchLanesSeparate({simulationTimeMs:5000},a,{...b,gridLaneOffsetM:2}),false,"same column");
  assert.equal(raceLaunchLanesSeparate({simulationTimeMs:0},a,b),false,"cars placed mid-race are not launching");
  assert.equal(raceLaunchLanesSeparate({simulationTimeMs:30000},a,b),false,"launch is over");
});

test("aggressive or poor defenders make wheel-to-wheel contact more likely",()=>{
  const pair=(attacker,defender)=>raceBattleContactProbability(dry,
    {performance:{driver:{aggression:attacker}}},{performance:{driver:{aggression:defender,defending:75}}});
  assert.ok(pair(75,60)>pair(60,60));
  assert.ok(pair(60,60)>pair(45,45));
  assert.ok(raceBattleContactProbability(wet,{performance:{driver:{aggression:60}}},{performance:{driver:{aggression:60,defending:75}}})>pair(60,60));
  assert.ok(pair(100,100)<=0.05);
});
