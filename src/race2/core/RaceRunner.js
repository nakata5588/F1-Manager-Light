// src/race2/core/RaceRunner.js
// RW8.3: Live and Fast execution are scheduling policies over one canonical core.
// Neither runner owns race physics; both advance RaceState exclusively through
// RaceSimulation.advanceRaceState(), the canonical batch wrapper over stepRaceState().

import { advanceRaceState, raceStepMs } from "./RaceSimulation.js";
import { cancelRaceCommand, queueRaceCommand } from "./RaceCommands.js";
export { raceStepMs };

const finite=(value,fallback=0)=>{
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

export function runCanonicalSteps(state,steps=1,options={}){
  return advanceRaceState(state,{steps,...options});
}

// One fixed step is a pure function of the RaceState object: the same state
// always yields the same next state and is never mutated. Live playback can
// therefore compute steps ahead of time (see prefetchCanonicalSteps) and pick
// them up later. Results are unchanged; only *when* the work is done moves,
// so the UI thread never has to run many steps inside one frame.
//
// The cache is a single short chain: `head` and the states that follow it.
// Consuming a step moves the head forward; anything else resets the chain, so
// at most MAX_PREFETCH_STEPS states are ever retained.
export const MAX_PREFETCH_STEPS=160;
let prefetchChain={head:null,steps:[]};

export function canonicalNextState(state){
  const chain=prefetchChain;
  if(state&&chain.head===state&&chain.steps.length){
    const next=chain.steps.shift();
    chain.head=next;
    return next;
  }
  const next=runCanonicalSteps(state,1);
  if(state&&chain.head===state)chain.head=next;
  return next;
}

function stopsPrefetch(state){
  if(!state||state.status==="finished")return true;
  return String(state?.raceControlState?.mode||"GREEN").toUpperCase()==="RED_FLAG";
}

/**
 * Computes up to `maxSteps` steps ahead of `state` into the step cache, until
 * `deadlineMs` (performance.now()) passes. Returns how many steps are ready and
 * whether the work is complete (target reached, race finished or red-flagged).
 */
export function prefetchCanonicalSteps(state,{maxSteps=0,deadlineMs=Infinity,now=()=>performance.now()}={}){
  const limit=Math.min(MAX_PREFETCH_STEPS,Math.max(0,Math.floor(finite(maxSteps,0))));
  if(!state)return {ready:0,complete:true};
  if(prefetchChain.head!==state)prefetchChain={head:state,steps:[]};
  const chain=prefetchChain;
  while(chain.steps.length<limit){
    const tail=chain.steps.length?chain.steps[chain.steps.length-1]:chain.head;
    if(stopsPrefetch(tail))return {ready:chain.steps.length,complete:true};
    if(now()>=deadlineMs)return {ready:chain.steps.length,complete:false};
    chain.steps.push(runCanonicalSteps(tail,1));
  }
  return {ready:chain.steps.length,complete:true};
}

export function clearCanonicalPrefetch(){
  prefetchChain={head:null,steps:[]};
}

/**
 * Stateful scheduler for UI/live execution. Wall-clock chunks are accumulated
 * and converted into canonical fixed steps. The remainder is retained so the
 * result is independent of render/update chunk size.
 */
export function createLiveRaceRunner(initialState,{accumulatorMs=0,onStepDiagnostic=null,diagnosticSampleEverySteps=1}={}){
  let state=initialState;
  let remainder=Math.max(0,finite(accumulatorMs,0));

  return {
    getState:()=>state,
    getAccumulatorMs:()=>remainder,
    advanceElapsed(elapsedMs){
      if(!state||state.status==="finished")return state;
      remainder+=Math.max(0,finite(elapsedMs,0));
      const stepMs=raceStepMs(state);
      // Floating-point elapsed chunks (for example 1000 × 0.1 ms) can sum to
      // a value microscopically below an exact step boundary. Use a bounded
      // tolerance only for scheduling; canonical race physics still advances
      // exclusively in exact fixed steps.
      const thresholdToleranceMs=Math.max(1e-9,stepMs*1e-12);
      const steps=Math.floor((remainder+thresholdToleranceMs)/stepMs);
      if(steps>0){
        let consumed=0;
        let redFlagActivated=false;
        for(let index=0;index<steps;index+=1){
          const beforeMode=String(state?.raceControlState?.mode||"GREEN").toUpperCase();
          state=onStepDiagnostic
            ?runCanonicalSteps(state,1,{onStepDiagnostic,diagnosticSampleEverySteps})
            :canonicalNextState(state);
          consumed+=1;
          const afterMode=String(state?.raceControlState?.mode||"GREEN").toUpperCase();
          if(beforeMode!=="RED_FLAG"&&afterMode==="RED_FLAG"){
            redFlagActivated=true;
            break;
          }
          if(!state||state.status==="finished")break;
        }
        remainder-=consumed*stepMs;
        if(redFlagActivated){
          // A race suspension invalidates queued live wall-clock catch-up.
          // Keep only a sub-step remainder; subsequent Red Flag/restart
          // progression happens after the UI has observed the stopped state.
          remainder=((remainder%stepMs)+stepMs)%stepMs;
        }
        if(Math.abs(remainder)<=thresholdToleranceMs)remainder=0;
      }
      return state;
    },
    step(){
      if(state&&state.status!=="finished"){
        state=onStepDiagnostic
          ?runCanonicalSteps(state,1,{onStepDiagnostic,diagnosticSampleEverySteps})
          :canonicalNextState(state);
      }
      return state;
    },
    queueCommand(command){
      state=queueRaceCommand(state,command);
      return state;
    },
    cancelCommand(criteria){
      state=cancelRaceCommand(state,criteria);
      return state;
    },
    snapshot(){
      return {state,accumulatorMs:remainder};
    },
  };
}

/**
 * Fast execution uses the exact same fixed-step primitive as Live. `steps` is
 * deliberately explicit: future autosim can choose batching without creating
 * a second simulation model.
 */
export function runFastRace(state,{steps=1}={}){
  return runCanonicalSteps(state,steps);
}

export function runFastRaceToEnd(state,{maxSteps=1_000_000}={}){
  let next=state;
  const limit=Math.max(0,Math.floor(finite(maxSteps,0)));
  for(let index=0;index<limit;index+=1){
    if(!next||next.status==="finished")return next;
    next=advanceRaceState(next,{steps:1});
  }
  if(next&&next.status!=="finished"){
    throw new Error(`RW2 race did not finish within ${limit} canonical steps`);
  }
  return next;
}
