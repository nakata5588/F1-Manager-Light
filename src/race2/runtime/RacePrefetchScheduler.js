// src/race2/runtime/RacePrefetchScheduler.js
// Spreads live race computation across the gaps between frames.
//
// Each Race View commit used to run every fixed step it was due in one go:
// at x16 that is ~13 steps (35-90 ms) inside a single frame, which is what the
// player sees as jumps. After each commit this scheduler computes the next
// steps in short slices on the UI thread, so by the time the next commit is
// due its steps are already cached (see canonicalNextState). The race itself
// is identical; only the timing of the work changes.

import { prefetchCanonicalSteps, raceStepMs } from "../core/RaceRunner.js";

const SLICE_MS=3;
const MAX_AHEAD_STEPS=120;
// Steps to keep ready, in multiples of the steps one commit consumes.
const AHEAD_COMMITS=2.5;

let job=null;
let pendingSlice=null;
let channel=null;
let averageElapsedMs=null;

function postSlice(fn){
  pendingSlice=fn;
  if(typeof MessageChannel!=="undefined"){
    if(!channel){
      channel=new MessageChannel();
      channel.port1.onmessage=()=>{
        const run=pendingSlice;
        pendingSlice=null;
        run?.();
      };
    }
    channel.port2.postMessage(0);
    return;
  }
  setTimeout(()=>{
    const run=pendingSlice;
    pendingSlice=null;
    run?.();
  },0);
}

function runSlice(){
  const current=job;
  if(!current)return;
  const now=typeof performance!=="undefined"?performance.now():Date.now();
  const result=prefetchCanonicalSteps(current.state,{
    maxSteps:current.targetSteps,
    deadlineMs:now+SLICE_MS,
  });
  if(job!==current)return; // a newer commit replaced this job
  if(result.complete){
    job=null;
    return;
  }
  postSlice(runSlice);
}

/**
 * Called after each live commit with the committed RaceState and the race
 * time that commit advanced. Browser only; tests and Node stay synchronous.
 */
export function scheduleCanonicalPrefetch(state,{elapsedMs=0}={}){
  if(typeof window==="undefined")return;
  if(!state||state.status==="finished")return;
  const elapsed=Math.max(0,Number(elapsedMs)||0);
  if(elapsed>0){
    averageElapsedMs=averageElapsedMs==null?elapsed:averageElapsedMs*.7+elapsed*.3;
  }
  const stepMs=Math.max(1,Number(raceStepMs(state))||100);
  const stepsPerCommit=Math.max(1,(averageElapsedMs??stepMs)/stepMs);
  const targetSteps=Math.min(MAX_AHEAD_STEPS,Math.ceil(stepsPerCommit*AHEAD_COMMITS)+2);
  const alreadyQueued=Boolean(job);
  job={state,targetSteps};
  if(!alreadyQueued||!pendingSlice)postSlice(runSlice);
}

export function cancelCanonicalPrefetch(){
  job=null;
}
