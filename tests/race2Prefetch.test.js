import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_PREFETCH_STEPS,
  canonicalNextState,
  clearCanonicalPrefetch,
  createLiveRaceRunner,
  prefetchCanonicalSteps,
  runCanonicalSteps,
} from "../src/race2/core/RaceRunner.js";
import { createRaceState } from "../src/race2/core/RaceState.js";
import { startRaceState } from "../src/race2/core/RaceSimulation.js";

function input(){
  const ids=[1,2,3,4,5,6];
  return {
    schemaVersion:15,
    engineVersion:"rw2",
    weekendKey:"prefetch",
    seed:"prefetch",
    year:1980,
    entries:ids.map((i)=>({driverId:`D${i}`,teamId:`T${Math.ceil(i/2)}`,carId:`C${i}`,status:"confirmed"})),
    drivers:ids.map((i)=>({driverId:`D${i}`,teamId:`T${Math.ceil(i/2)}`,performance:{raceScore:70+i,overtaking:60+i,defending:60}})),
    cars:ids.map((i)=>({carId:`C${i}`,driverId:`D${i}`,teamId:`T${Math.ceil(i/2)}`,performance:{race:72+(i%3),reliability:100}})),
    startingGrid:ids.map((i)=>({driverId:`D${i}`,teamId:`T${Math.ceil(i/2)}`,gridPosition:i})),
    track:{
      schemaVersion:2,trackId:"T",year:1980,lengthM:3000,laps:3,traits:{},startFinish:{progress:0,distanceM:0},
      sectors:[
        {id:"sector_1",sector:1,startM:0,endM:1000,lengthM:1000},
        {id:"sector_2",sector:2,startM:1000,endM:2000,lengthM:1000},
        {id:"sector_3",sector:3,startM:2000,endM:3000,lengthM:1000},
      ],
      speedProfile:{source:"neutral",detailed:false,sampleSpacingM:3000,windowM:null,samples:[{distanceM:0,severity:0}]},
    },
    weather:{state:"SUNNY",avg_temp_c:22,track_temp_c:30,timeline:[]},
    raceControl:{rules:{}},
  };
}

test("prefetched steps give exactly the same race as computing them on demand",()=>{
  clearCanonicalPrefetch();
  const initial=startRaceState(createRaceState(input(),{stepMs:100}));
  const plain=[];
  let state=initial;
  for(let k=0;k<400&&state.status!=="finished";k+=1){
    state=runCanonicalSteps(state,1);
    plain.push(JSON.stringify(state));
  }

  const runner=createLiveRaceRunner(initial);
  const live=[];
  for(let k=0;k<plain.length;k+=1){
    if(k%7===0)prefetchCanonicalSteps(runner.getState(),{maxSteps:12});
    runner.advanceElapsed(100);
    live.push(JSON.stringify(runner.getState()));
  }
  assert.deepEqual(live,plain);
});

test("a changed state (e.g. a queued command) never reuses prefetched steps",()=>{
  clearCanonicalPrefetch();
  const initial=startRaceState(createRaceState(input(),{stepMs:100}));
  prefetchCanonicalSteps(initial,{maxSteps:5});
  const edited={...initial,commandQueue:[...(initial.commandQueue||[])]};
  assert.deepEqual(canonicalNextState(edited),runCanonicalSteps(edited,1));
});

test("prefetch respects its deadline and never holds more than the cap",()=>{
  clearCanonicalPrefetch();
  const initial=startRaceState(createRaceState(input(),{stepMs:100}));
  let calls=0;
  const partial=prefetchCanonicalSteps(initial,{maxSteps:50,deadlineMs:3,now:()=>calls++});
  assert.equal(partial.complete,false);
  assert.ok(partial.ready>=1&&partial.ready<50);
  const full=prefetchCanonicalSteps(initial,{maxSteps:10_000});
  assert.ok(full.ready<=MAX_PREFETCH_STEPS);
});
