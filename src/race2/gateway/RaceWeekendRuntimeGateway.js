// src/race2/gateway/RaceWeekendRuntimeGateway.js
// RW8.14E — gameplay-facing dispatch boundary for canonical race elapsed time.
//
// Keep the routing decision outside React/Zustand and outside the race physics:
// callers provide elapsed wall-clock time; only an explicitly RW2-locked race
// may enter RaceRuntime. Legacy weekends deliberately receive the original
// game-state reference so their sector/lap path remains untouched.

import {
  RACE_WEEKEND_ENGINES,
  normalizeRaceWeekendEngineVersion,
} from "../contracts/raceContracts.js";
import {
  advanceCanonicalRaceWeekendElapsed,
  applyCanonicalRaceWeekendRedFlagWork,
  cancelCanonicalRaceWeekendCommand,
  canonicalRaceWeekendNeedsCheckpoint,
  canonicalRaceWeekendView,
  queueCanonicalRaceWeekendCommand,
  runCanonicalRaceWeekendBatch,
} from "../runtime/RaceRuntime.js";
import { scheduleCanonicalPrefetch } from "../runtime/RacePrefetchScheduler.js";

export const CANONICAL_RACE_ENGINE_VERSION=RACE_WEEKEND_ENGINES.RW2;

export function raceWeekendUsesCanonicalRuntime(gs){
  const weekend=gs?.raceWeekendState;
  return Boolean(
    weekend&&
    normalizeRaceWeekendEngineVersion(weekend.engine_version,{fallback:RACE_WEEKEND_ENGINES.LEGACY})===CANONICAL_RACE_ENGINE_VERSION&&
    String(weekend.phase||"").trim().toLowerCase()==="race"
  );
}

export function advanceRaceWeekendElapsed(gs,{gp=null,elapsedMs=0,stepMs=null}={}){
  if(!raceWeekendUsesCanonicalRuntime(gs))return gs;
  const next=advanceCanonicalRaceWeekendElapsed(gs,{gp,elapsedMs,stepMs});
  // Compute the next commit's steps between frames (browser only).
  scheduleCanonicalPrefetch(next?.raceWeekendState?.canonical_race_runtime?.state,{elapsedMs});
  return next;
}

export function autosimRaceWeekendBatch(gs,{gp=null,steps=250}={}){
  if(!raceWeekendUsesCanonicalRuntime(gs))return gs;
  return runCanonicalRaceWeekendBatch(gs,{gp,steps});
}

export function raceWeekendCanonicalView(gs){
  if(!raceWeekendUsesCanonicalRuntime(gs))return null;
  return canonicalRaceWeekendView(gs);
}


export function queueRaceWeekendCanonicalCommand(gs,{gp=null,command=null}={}){
  if(!raceWeekendUsesCanonicalRuntime(gs))return gs;
  return queueCanonicalRaceWeekendCommand(gs,{gp,command});
}

export function cancelRaceWeekendCanonicalCommand(gs,{gp=null,criteria={}}={}){
  if(!raceWeekendUsesCanonicalRuntime(gs))return gs;
  return cancelCanonicalRaceWeekendCommand(gs,{gp,criteria});
}

export function applyRaceWeekendCanonicalRedFlagWork(gs,{gp=null,work=null}={}){
  if(!raceWeekendUsesCanonicalRuntime(gs))return gs;
  return applyCanonicalRaceWeekendRedFlagWork(gs,{gp,work});
}

// Minimum real time between automatic checkpoints while a race is playing.
// A checkpoint serialises the whole career to browser storage; spacing them by
// race time alone meant several full saves per second at x16 playback.
export const RACE_WEEKEND_CHECKPOINT_MIN_REAL_MS=15000;
let lastRealCheckpointAtMs=null;

function runtimeStatus(gs){
  return String(gs?.raceWeekendState?.canonical_race_runtime?.state?.status||"").toLowerCase();
}

export function raceWeekendCanonicalCheckpointDue(previousGs,nextGs,options={}){
  if(!raceWeekendUsesCanonicalRuntime(nextGs))return false;
  if(!canonicalRaceWeekendNeedsCheckpoint(previousGs,nextGs,options))return false;
  const finishedNow=runtimeStatus(nextGs)==="finished"&&runtimeStatus(previousGs)!=="finished";
  const minRealMs=Math.max(0,Number(options?.minRealIntervalMs??RACE_WEEKEND_CHECKPOINT_MIN_REAL_MS)||0);
  const nowMs=Number.isFinite(Number(options?.nowMs))?Number(options.nowMs):Date.now();
  if(!finishedNow&&lastRealCheckpointAtMs!=null&&nowMs>=lastRealCheckpointAtMs&&nowMs-lastRealCheckpointAtMs<minRealMs){
    return false;
  }
  lastRealCheckpointAtMs=nowMs;
  return true;
}
