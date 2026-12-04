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

// Automatic checkpoints while a race is playing. A checkpoint serialises the
// whole career to browser storage in one blocking step, which shows as a
// visible hitch in the Race View, so live playback no longer saves on a
// timer. The career is still saved when the race finishes, when a red flag
// stops it, after every player command (GameStore) and whenever the tab is
// hidden or closed (App SessionPersistenceBinder).
function runtimeState(gs){
  return gs?.raceWeekendState?.canonical_race_runtime?.state||null;
}

function runtimeStatus(gs){
  return String(runtimeState(gs)?.status||"").toLowerCase();
}

function runtimeControl(gs){
  return String(runtimeState(gs)?.raceControlState?.mode||"GREEN").toUpperCase();
}

export function raceWeekendCanonicalCheckpointDue(previousGs,nextGs){
  if(!raceWeekendUsesCanonicalRuntime(nextGs))return false;
  if(!runtimeState(nextGs))return false;
  const finishedNow=runtimeStatus(nextGs)==="finished"&&runtimeStatus(previousGs)!=="finished";
  const redFlagNow=runtimeControl(nextGs)==="RED_FLAG"&&runtimeControl(previousGs)!=="RED_FLAG";
  return finishedNow||redFlagNow;
}
