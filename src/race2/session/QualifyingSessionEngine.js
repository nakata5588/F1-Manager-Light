// src/race2/session/QualifyingSessionEngine.js
// Qualifying on the RW2 session core: builds a session input from the game
// state (entered cars, session weather, era format) and runs it.
//
// The live session view and "simulate" use the same state machine; this module
// also offers a headless run for simulated weekends.

import { buildRaceWeekendInput } from "../adapters/GameStateInputAdapter.js";
import {
  createSessionState,
  runSessionToEnd,
  sessionResults,
} from "../core/SessionSimulation.js";
import { qualifyingSessionLengthMs } from "../../domain/qualifyingFormats.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

function sessionWeatherRow(sessionWeather){
  if(!sessionWeather)return null;
  const track=sessionWeather?.track||{};
  return {
    lap:1,
    state:sessionWeather?.state??"SUNNY",
    rain_intensity:finite(sessionWeather?.rain_intensity,0),
    track_wetness:finite(track?.start_wetness??sessionWeather?.track_wetness,0),
    grip_index:finite(track?.grip_index??sessionWeather?.grip_index,60),
    air_temp_c:finite(sessionWeather?.air_temp_c,22),
    track_temp_c:finite(sessionWeather?.track_temp_c,30),
    visibility_index:finite(sessionWeather?.visibility_index,100),
    spray_index:finite(sessionWeather?.spray_index,0),
    standing_water_index:finite(sessionWeather?.standing_water_index,0),
    raceability_index:finite(sessionWeather?.raceability_index,100),
  };
}

/**
 * RaceWeekendInput restricted to the drivers taking part in this session,
 * with the session's weather instead of the race timeline.
 */
export function buildQualifyingSessionInput(gs,{gp=null,eligibleDriverIds=null,sessionWeather=null}={}){
  const input=buildRaceWeekendInput(gs,{gp});
  const eligible=Array.isArray(eligibleDriverIds)&&eligibleDriverIds.length
    ?new Set(eligibleDriverIds.map(String))
    :null;
  const keep=(row)=>!eligible||eligible.has(String(row?.driverId??row?.driver_id??""));
  const weatherRow=sessionWeatherRow(sessionWeather);
  return {
    ...input,
    entries:(input.entries||[]).filter(keep),
    drivers:(input.drivers||[]).filter(keep),
    cars:(input.cars||[]).filter(keep),
    startingGrid:[],
    weather:weatherRow
      ?{...(input.weather||{}),...weatherRow,timeline:[weatherRow]}
      :input.weather,
  };
}

/** Session options for one qualifying session of a rule (1-based index). */
export function qualifyingSessionOptions(rule,{sessionIndex=1,sessionId=null,playerTeamId=null,initialTrackLaps=0}={}){
  return {
    kind:"qualifying",
    sessionId,
    durationMs:qualifyingSessionLengthMs(rule,sessionIndex),
    singleLap:Boolean(rule?.single_lap),
    lapAllowance:rule?.lap_allowance??null,
    playerTeamId,
    initialTrackLaps,
  };
}

export function createQualifyingSession(gs,{gp=null,eligibleDriverIds=null,sessionWeather=null,rule=null,sessionIndex=1,sessionId=null}={}){
  const input=buildQualifyingSessionInput(gs,{gp,eligibleDriverIds,sessionWeather});
  return createSessionState(input,qualifyingSessionOptions(rule,{
    sessionIndex,
    sessionId,
    playerTeamId:gs?.team?.team_id??gs?.team?.id??null,
  }));
}

/** Run one qualifying session to the flag without a view. */
export function runQualifyingSessionHeadless(gs,options={}){
  const state=runSessionToEnd(createQualifyingSession(gs,options));
  return {state,results:sessionResults(state)};
}

// Headless qualifying on the session core blocks for several seconds on a
// full grid, so simulated weekends keep the score model until the live
// session view drives it in batches. Live session results are always used.
export const HEADLESS_QUALIFYING_SESSION_ENABLED=false;

/**
 * Replace score-model qualifying rows with timed-session rows. Returns the
 * original rows unless the session timed every entrant.
 * `rows` are GPEngine qualifying rows ({pos, driver, performance, lap_time_ms, ...}).
 */
export function qualifyingRowsFromSession(rows,sessionRows){
  if(!Array.isArray(sessionRows)||!sessionRows.length)return rows;
  const idOf=(row)=>String(row?.driver?.driver_id??row?.driver?.id??row?.driver_id??"");
  const timed=new Map(sessionRows
    .filter((row)=>row?.best_time_ms!=null)
    .map((row)=>[String(row.driver_id),row]));
  if(!(rows||[]).every((row)=>timed.has(idOf(row))))return rows;
  return [...rows]
    .map((row)=>{
      const session=timed.get(idOf(row));
      return {
        ...row,
        lap_time_ms:Number(session.best_time_ms),
        laps:session.laps??null,
        best_sectors:session.best_sectors??null,
        session_source:"rw2_timed_session",
      };
    })
    .sort((a,b)=>a.lap_time_ms-b.lap_time_ms||idOf(a).localeCompare(idOf(b)))
    .map((row,index)=>({...row,pos:index+1}));
}
