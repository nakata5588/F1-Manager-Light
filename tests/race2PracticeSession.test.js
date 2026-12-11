import test from "node:test";
import assert from "node:assert/strict";
import {
  PRACTICE_RUN_PROGRAMMES,
  initialPracticeRecord,
  practiceRunPatch,
  practiceSetupForWeekend,
  recordPracticeRun,
  setPracticeCarSetup,
} from "../src/race2/session/PracticeSessionEngine.js";
import { trackSetupOptimum } from "../src/domain/carSetup.js";

const state={
  track:{trackId:"t",year:1980,speedProfile:{samples:[0,0.4,0.6,0.1,0,0.5].map((severity)=>({severity}))}},
  cars:[
    {carId:"C1",driverId:"D1",session:{phase:"garage"},performance:{car:{race:80}}},
    {carId:"C2",driverId:"D2",session:{phase:"flying"},performance:{car:{race:80}}},
  ],
};

test("programmes carry their laps and fuel into the release",()=>{
  assert.equal(practiceRunPatch("long_run").flyingLaps,PRACTICE_RUN_PROGRAMMES.long_run.flyingLaps);
  assert.ok(practiceRunPatch("long_run").fuelLaps>practiceRunPatch("quali_sim").fuelLaps);
});

test("setup changes only in the garage",()=>{
  const garage=setPracticeCarSetup(state,"C1",{wing:70});
  assert.equal(garage.cars[0].performance.car.setup.values.wing,70);
  assert.equal(garage.cars[0].performance.car.race,80);
  assert.equal(setPracticeCarSetup(state,"C2",{wing:70}),state);
});

test("setup work builds knowledge, long runs build race knowledge",()=>{
  const start=initialPracticeRecord(state,state.cars[0]);
  const setupRun=recordPracticeRun(start,{state,car:state.cars[0],programmeId:"setup",timedLaps:4});
  const longRun=recordPracticeRun(start,{state,car:state.cars[0],programmeId:"long_run",timedLaps:10});
  assert.ok(setupRun.knowledge>longRun.knowledge);
  assert.ok(longRun.raceKnowledge>setupRun.raceKnowledge);
  assert.equal(setupRun.runs.length,1);
  assert.equal(setupRun.laps,4);
});

test("a good setup builds confidence, a bad one costs it; feedback points to the error",()=>{
  const optimum=trackSetupOptimum(state.track);
  const base=initialPracticeRecord(state,state.cars[0]);
  const good=recordPracticeRun({...base,values:{...optimum}},{state,car:state.cars[0],programmeId:"setup",timedLaps:4});
  const bad=recordPracticeRun({...base,values:{wing:100,gearing:0,suspension:0,ride_height:100}},{state,car:state.cars[0],programmeId:"setup",timedLaps:4,technicalFeedback:80});
  assert.ok(good.confidence>base.confidence);
  assert.ok(bad.confidence<base.confidence);
  assert.ok(bad.runs[0].feedback.length>=2);
  assert.equal(good.runs[0].feedback.length,0);
});

test("the weekend setup keeps more of its gain in the race after long runs",()=>{
  const base=initialPracticeRecord(state,state.cars[0]);
  const none=practiceSetupForWeekend(base,state);
  const long=practiceSetupForWeekend({...base,raceKnowledge:80},state);
  assert.equal(none.race_weight,0.5);
  assert.ok(long.race_weight>0.85);
  assert.ok(Object.keys(none.values).includes("wing"));
});
