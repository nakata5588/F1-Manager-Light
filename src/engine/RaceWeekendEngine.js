// src/engine/RaceWeekendEngine.js
import { buildRaceEntryState } from "../domain/raceEntry.js";
import { ensureTemporaryReplacements } from "./ReplacementEngine.js";
import { runRaceWeekend, simulateQualifyingSession } from "./GPEngine.js";
import { practiceProgramme, simulatePracticeSession } from "./PracticeSetupEngine.js";
import { managedPracticeState, appendPracticeStint, canRunPracticeStint, markPracticeDamage, repairPracticeCar, advancePracticeClock, practiceDriversRequiringSimulation } from "./ManagedPracticeSession.js";
import { createRaceStrategyState, refreshPlayerRaceStrategyFromForecast, setRaceStrategySelection as setRaceStrategySelectionState } from "./RaceStrategyEngine.js";
import { advanceLivePitClock, advanceLiveRace, advanceLiveRaceSector, assessLiveRaceRestart, cancelLiveRaceCommand, createLiveRaceState, fastForwardLiveRaceRestart, finalizedLiveRaceRows, issueLiveRaceCommand, liveRaceReadyToFinalize, prepareLiveRaceRestart, restartLiveRaceFromRedFlag, resumeLiveRace } from "./LiveRaceEngine.js";
import { applyRedFlagDamageRepair, applyRedFlagRestartStrategy, applyRedFlagTyreChange } from "./RedFlagWorkEngine.js";
import { driverCondition } from "../domain/driverRating.js";
import { appendDriverMentalStateLog, applyMentalStateDeltaToCondition } from "../domain/driverMentalState.js";
import { createWeekendWeatherState, observeWeekendWeatherSession, weekendWeatherSession } from "./WeekendWeatherEngine.js";
import {
  advancingDriverIds,
  buildQualifyingClassification,
  buildStartingGrid,
  buildWeekendSessions,
  currentQualifyingSession,
  nextPendingCompetitiveSession,
  qualifyingEntrantsForSession,
  resolveQualifyingRules,
  weekendScheduleFromSessions,
} from "./QualifyingRulesEngine.js";
import { lockRaceWeekendEngineVersion, raceWeekendEngineVersion } from "../race2/gateway/RaceWeekendGateway.js";
import { RACE_WEEKEND_ENGINES } from "../race2/contracts/raceContracts.js";
import {
  HEADLESS_QUALIFYING_SESSION_ENABLED,
  qualifyingRowsFromSession,
  runQualifyingSessionHeadless,
} from "../race2/session/QualifyingSessionEngine.js";
import {
  canonicalRacePostRaceContext,
  projectCanonicalRaceStateToOfficialRows,
} from "../race2/adapters/OfficialRaceResultProjection.js";

const clampISO=(iso)=>String(iso||"").slice(0,10);

function parseISO(iso){
  const [y,m,d]=clampISO(iso).split("-").map(Number);
  return new Date(Date.UTC(y||0,(m||1)-1,d||1));
}
function gpDateISO(gp){
  return clampISO(gp?.dateISO||gp?.date||gp?.race_date||gp?.start_date||gp?.end_date||gp?.raceDate);
}
function gpId(gp,roundIndex){
  return String(gp?.gp_id||gp?.id||gp?.track_id||`round_${Number(roundIndex)+1}`);
}
function driverIdOf(row){
  return String(row?.driver_id??row?.driver?.driver_id??row?.id??"");
}
function teamForDriver(raceEntryState,driverId){
  return (raceEntryState?.entries||[]).find(
    (entry)=>String(entry?.driver_id??"")===String(driverId??"")
  )?.team_id||null;
}
function dateReached(current,target){
  const a=parseISO(current).getTime();
  const b=parseISO(target).getTime();
  return Number.isFinite(a)&&Number.isFinite(b)&&a>=b;
}
function sessionWithPatch(sessions,id,patch){
  return (sessions||[]).map((row)=>String(row?.id)===String(id)?{...row,...patch}:row);
}
function targetGpForWeekend(weekend,gp){
  return gp||{
    gp_id:weekend.gp_id,
    gp_name:weekend.gp_name,
    track_id:weekend.track_id,
    race_date:weekend.raceDate,
  };
}
function competitiveSessions(weekend){
  return (weekend?.sessions||[]).filter((row)=>["prequalifying","qualifying"].includes(row?.type));
}
function phaseAfterCompetitiveSession(weekend,currentDate){
  const next=nextPendingCompetitiveSession(weekend);
  if(!next)return "grid_ready";
  return dateReached(currentDate,next.dateISO)?"qualifying":"qualifying_wait";
}

function applyQualifyingFatigue(gs,rows,sessionType){
  const cost=sessionType==="prequalifying"?2:3;
  const dict={...(gs?.driverAttributes||{})};
  let mentalStateLog={...(gs?.driverMentalStateLog||{})};
  for(const row of rows||[]){
    const did=driverIdOf(row);
    if(!did)continue;
    const current=driverCondition(gs,did);
    const nextCondition=applyMentalStateDeltaToCondition(current,{fatigue:cost});
    dict[did]=nextCondition;
    mentalStateLog=appendDriverMentalStateLog(mentalStateLog,did,{
      before:current,
      after:nextCondition,
      source:sessionType,
      reason:sessionType==="prequalifying"?"Pre-qualifying session":"Qualifying session",
      dateISO:gs?.currentDateISO,
      meta:{fatigue_cost:cost},
    });
  }
  return {...gs,driverAttributes:dict,driverMentalStateLog:mentalStateLog};
}

export const RACE_WEEKEND_PHASES=Object.freeze([
  "practice",
  "practice_complete",
  "qualifying",
  "qualifying_wait",
  "grid_ready",
  "race",
  "results",
  "completed",
]);

export function raceWeekendSchedule(gp,ruleInput={}){
  const sessions=buildWeekendSessions(ruleInput,gp);
  return {
    ...weekendScheduleFromSessions(sessions),
    sessions,
  };
}

export function isRaceWeekendActive(gs){
  const phase=String(gs?.raceWeekendState?.phase||"");
  return Boolean(phase)&&phase!=="completed";
}

export function createRaceWeekendState(gs,{roundIndex,gp,engineVersion=null}={}){
  if(!gs||!gp)return gs;
  const id=gpId(gp,roundIndex);
  const existing=gs?.raceWeekendState;
  if(existing&&String(existing.gp_id)===id&&String(existing.phase)!=="completed")return gs;
  const lockedEngineVersion=lockRaceWeekendEngineVersion(null,{requestedEngineVersion:engineVersion});

  let next=ensureTemporaryReplacements(gs,{roundIndex,gp});
  const qualifyingRule=resolveQualifyingRules(next,gp);
  const raceEntryState=buildRaceEntryState(next,{
    roundIndex,
    gp,
    teamEntryLimits:qualifyingRule.team_entry_limits,
  });
  const schedule=raceWeekendSchedule(gp,qualifyingRule);
  const weekendWeather=createWeekendWeatherState(next,{gp,sessions:schedule.sessions});
  const provisionalWeekend={
    engine_version:lockedEngineVersion,
    key:`${Number(next?.activeYear)||Number(gp?.year)||"season"}_${Number(roundIndex)+1}_${id}`,
    gp_id:id,
    track_id:gp?.track_id||null,
    raceDate:schedule.raceDate,
    active_session_id:"practice",
    weekend_weather:weekendWeather,
  };
  const strategyBuilt=createRaceStrategyState({...next,raceWeekendState:provisionalWeekend},{gp,raceEntryState});
  next=strategyBuilt.gameState;
  const state={
    engine_version:lockedEngineVersion,
    key:`${Number(next?.activeYear)||Number(gp?.year)||"season"}_${Number(roundIndex)+1}_${id}`,
    year:Number(next?.activeYear)||Number(gp?.year)||null,
    roundIndex:Number(roundIndex)||0,
    round:Number(roundIndex)+1,
    gp_id:id,
    gp_name:gp?.gp_name||gp?.name||`Round ${Number(roundIndex)+1}`,
    track_id:gp?.track_id||null,
    phase:"practice",
    created_at:clampISO(next?.currentDateISO),
    practiceDate:schedule.practiceDate,
    qualifyingDate:schedule.qualifyingDate,
    raceDate:schedule.raceDate,
    weekendStartDate:schedule.weekendStartDate,
    sessions:schedule.sessions,
    active_session_id:"practice",
    entrants:(raceEntryState.entries||[]).map((entry)=>({...entry})),
    qualifying_rule_snapshot:{...qualifyingRule},
    practice:null,
    practice_selections:{},
    weekend_weather:weekendWeather,
    qualifying:{
      status:"pending",
      strategy:qualifyingRule.strategy,
      session_count:qualifyingRule.session_count,
      max_starters:qualifyingRule.max_starters,
      classification:[],
    },
    grid_penalties:[],
    startingGrid:null,
    // Backwards-compatible read alias. The authoritative entity is startingGrid.
    grid:null,
    race_strategy:strategyBuilt.state,
    completed_at:null,
  };
  return {...next,raceEntryState,raceWeekendState:state};
}

export function weekendStateForCurrentRound(gs){
  return gs?.raceWeekendState||null;
}

export function syncRaceWeekendPhaseForDate(gs,dateISO=gs?.currentDateISO){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase==="completed")return gs;
  const date=clampISO(dateISO);
  let phase=weekend.phase;
  let activeSessionId=weekend.active_session_id;

  // Report phases are deliberate user-facing gates. Calendar ticks must not
  // skip Practice or Qualifying reports even when the next session is on the
  // same date.
  if(phase==="grid_ready"&&dateReached(date,weekend.raceDate)){
    phase="race";
    activeSessionId="race";
  }
  if(phase==="results"&&date>weekend.raceDate){
    phase="completed";
    activeSessionId=null;
  }

  if(phase===weekend.phase&&activeSessionId===weekend.active_session_id)return gs;
  return {
    ...gs,
    raceWeekendState:{
      ...weekend,
      phase,
      active_session_id:activeSessionId,
      completed_at:phase==="completed"?date:weekend.completed_at,
    },
  };
}

export function continueRaceWeekendSession(gs){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase==="completed")return gs;
  const date=clampISO(gs?.currentDateISO);

  if(["practice_complete","qualifying_wait"].includes(String(weekend.phase))){
    const next=nextPendingCompetitiveSession(weekend);
    if(next&&dateReached(date,next.dateISO)){
      return {
        ...gs,
        raceWeekendState:{
          ...weekend,
          phase:"qualifying",
          active_session_id:next.id,
        },
      };
    }
    if(
      weekend.phase==="qualifying_wait"&&
      !next&&
      weekend?.qualifying?.status==="completed"&&
      (weekend?.startingGrid?.rows||weekend?.grid||[]).length
    ){
      return {
        ...gs,
        raceWeekendState:{
          ...weekend,
          phase:"grid_ready",
          active_session_id:"grid",
        },
      };
    }
  }

  if(weekend.phase==="grid_ready"&&dateReached(date,weekend.raceDate)){
    return {
      ...gs,
      raceWeekendState:{
        ...weekend,
        phase:"race",
        active_session_id:"race",
      },
    };
  }

  return gs;
}

export function shouldCreateWeekendForDate(gs,{roundIndex,gp,dateISO}={}){
  if(!gp)return false;
  const rule=resolveQualifyingRules(gs,gp);
  const schedule=raceWeekendSchedule(gp,rule);
  const date=clampISO(dateISO||gs?.currentDateISO);
  if(!date||!schedule.raceDate)return false;
  if(date<schedule.weekendStartDate||date>schedule.raceDate)return false;
  const existing=gs?.raceWeekendState;
  if(existing&&existing.phase!=="completed")return false;
  return true;
}

export function setPracticeProgramme(gs,{driverId,programmeId}={}){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase!=="practice"||!driverId)return gs;
  const programme=practiceProgramme(programmeId);
  return {
    ...gs,
    raceWeekendState:{
      ...weekend,
      practice_selections:{
        ...(weekend.practice_selections||{}),
        [String(driverId)]:programme.id,
      },
    },
  };
}


/** Execute only the requested driver through the canonical Practice core.
 * Persist every result and effect immediately; the next stint inherits the
 * last setup, knowledge, fatigue and component wear.
 */
export function runManagedPracticeStint(gs,{driverId,minutes=10}={}){
  const w=gs?.raceWeekendState;
  if(!w||w.phase!=="practice")return gs;
  const id=String(driverId??"");
  const state=managedPracticeState(w);
  if(!canRunPracticeStint(state,id,minutes))return gs;
  const programmeId=w.practice_selections?.[id]||"balanced";
  const targetGp=targetGpForWeekend(w,gs?.calendar?.[Number(w.roundIndex)||0]);
  const previous=state.stints.filter(row=>row.driver_id===id).at(-1)?.outcome;
  const simulated=simulatePracticeSession(gs,{
    gp:targetGp,
    selections:{[id]:programmeId},
    driverIds:[id],
    managedStint:{
      minutes:Number(minutes),sequence:state.stints.length,
      priorSetup:previous?.setup||null,
      priorKnowledge:previous?.setup_knowledge||0,
    },
  });
  const result=simulated.practice?.results?.find(row=>String(row.driver_id)===id);
  if(!result)return gs;
  let next=appendPracticeStint(state,{driverId:id,programmeId,minutes,outcome:result});
  if(result.issue_type)next=markPracticeDamage(next,id,result.issue_note);
  return {...simulated.gameState,raceWeekendState:{...w,managed_practice:next}};
}
/** Tick shared Practice clock: a selected car runs one canonical minute;
 * no selected car consumes session time without awarding imaginary results.
 */
export function advanceManagedPracticeMinute(gs,{driverIds=[],driverId=null}={}){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase!=="practice")return gs;
  const initial=managedPracticeState(weekend);
  if(initial.elapsed_minutes>=initial.duration_minutes)return gs;
  const entrants=new Set((gs?.raceEntryState?.entries||[]).map(entry=>String(entry.driver_id)));
  const requested=Array.isArray(driverIds)?driverIds:[driverId];
  const ids=[...new Set((requested.length?requested:[driverId]).map(String))]
    .filter(id=>id&&id!=="null"&&entrants.has(id)&&!initial.repairs?.[id]);
  if(!ids.length){
    return {...gs,raceWeekendState:{...weekend,managed_practice:advancePracticeClock(initial,1)}};
  }
  // Both cars share the same minute. Each simulator call receives the same
  // starting clock, but inherits the preceding call's independent car effects.
  let next=gs;
  let ran=0;
  for(const id of ids){
    const current=managedPracticeState(next.raceWeekendState);
    const withSharedStart={...next,raceWeekendState:{
      ...next.raceWeekendState,
      managed_practice:{...current,elapsed_minutes:initial.elapsed_minutes},
    }};
    const after=runManagedPracticeStint(withSharedStart,{driverId:id,minutes:1});
    if(after!==withSharedStart){next=after;ran++;}
  }
  if(!ran)return {...gs,raceWeekendState:{...weekend,managed_practice:advancePracticeClock(initial,1)}};
  return {...next,raceWeekendState:{...next.raceWeekendState,managed_practice:{
    ...next.raceWeekendState.managed_practice,
    elapsed_minutes:initial.elapsed_minutes+1,
  }}};
}
export function repairManagedPracticeCar(gs,{driverId,minutes=15}={}){
  const w=gs?.raceWeekendState;
  if(!w||w.phase!=="practice")return gs;
  return {...gs,raceWeekendState:{...w,managed_practice:repairPracticeCar(managedPracticeState(w),{driverId:String(driverId),minutes})}};
}

export function setRaceStrategy(gs,{driverId,patch}={}){
  return setRaceStrategySelectionState(gs,{driverId,patch});
}

export function startLiveRace(gs,{gp}={}){
  return createLiveRaceState(gs,{gp});
}

export function advanceLiveRaceSession(gs,{gp,laps=1}={}){
  return advanceLiveRace(gs,{gp,laps});
}

export function advanceLiveRaceSectorSession(gs,{gp,sectors=1}={}){
  return advanceLiveRaceSector(gs,{gp,sectors});
}

export function advanceLivePitClockSession(gs,{deltaMs=250}={}){
  return advanceLivePitClock(gs,{deltaMs});
}

export function setLiveRaceCommand(gs,command={}){
  return issueLiveRaceCommand(gs,command);
}

export function cancelLiveRaceOrder(gs,command={}){
  return cancelLiveRaceCommand(gs,command);
}

export function setRedFlagTyreWork(gs,command={}){
  return applyRedFlagTyreChange(gs,command);
}

export function setRedFlagDamageRepair(gs,command={}){
  return applyRedFlagDamageRepair(gs,command);
}

export function setRedFlagRestartStrategy(gs,command={}){
  return applyRedFlagRestartStrategy(gs,command);
}

export function assessLiveRaceRestartSession(gs){
  return assessLiveRaceRestart(gs);
}

export function fastForwardLiveRaceRestartSession(gs){
  return fastForwardLiveRaceRestart(gs);
}

export function prepareLiveRaceRestartSession(gs){
  return prepareLiveRaceRestart(gs);
}

export function resumeLiveRaceSession(gs){
  return resumeLiveRace(gs);
}

export function restartLiveRaceFromRedFlagSession(gs){
  return restartLiveRaceFromRedFlag(gs);
}

export function completePracticeSession(gs,{gp}={}){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase!=="practice")return gs;
  const targetGp=targetGpForWeekend(weekend,gp);
  const managed=weekend.managed_practice;
  const managedDrivers=new Set((managed?.stints||[]).map(row=>String(row.driver_id)));
  const eligibleIds=practiceDriversRequiringSimulation(
    gs?.raceEntryState?.entries||[],managed?.stints||[]
  );
  const session=simulatePracticeSession(gs,{
    gp:targetGp,
    selections:weekend.practice_selections||{},
    driverIds:managedDrivers.size?eligibleIds:null,
  });
  if(managedDrivers.size&&session.practice){
    const managedResults=[...managedDrivers].map(id=>{
      const stints=managed.stints.filter(row=>String(row.driver_id)===id);
      const last=stints.at(-1)?.outcome;
      if(!last)return null;
      return {
        ...last,
        preparation_gain:Math.round(stints.reduce((sum,row)=>sum+Number(row.outcome?.preparation_gain||0),0)*10)/10,
        fatigue_cost:Math.round(stints.reduce((sum,row)=>sum+Number(row.outcome?.fatigue_cost||0),0)*10)/10,
        qualifying_bonus:Math.round(stints.reduce((sum,row)=>sum+Number(row.outcome?.qualifying_bonus||0),0)*100)/100,
        race_bonus:Math.round(stints.reduce((sum,row)=>sum+Number(row.outcome?.race_bonus||0),0)*100)/100,
        managed_stints:stints.length,
      };
    }).filter(Boolean);
    session.practice.results=[...session.practice.results,...managedResults];
  }
  if(!session.practice)return gs;

  const sessions=sessionWithPatch(weekend.sessions,"practice",{
    status:"completed",
    completed_at:clampISO(gs?.currentDateISO),
  });
  const interim={...weekend,sessions};
  const nextCompetitive=nextPendingCompetitiveSession(interim);

  const weatherObserved=observeWeekendWeatherSession(session.gameState,"practice");
  return {
    ...weatherObserved,
    raceWeekendState:{
      ...interim,
      weekend_weather:weatherObserved?.raceWeekendState?.weekend_weather||interim.weekend_weather,
      phase:"practice_complete",
      active_session_id:nextCompetitive?.id||"grid",
      practice_selections:weekend.practice_selections||{},
      practice:session.practice,
    },
  };
}

// RW2 weekends: qualifying times from a timed session on the race core —
// the live session the player watched, or a headless run when enabled.
function timedSessionQualifying(gs,simulated,{weekend,current,targetGp,eligibleDriverIds,liveSessionResults,headless}){
  if(raceWeekendEngineVersion(weekend)!==RACE_WEEKEND_ENGINES.RW2||current.type==="prequalifying"){
    return simulated;
  }
  let sessionRows=Array.isArray(liveSessionResults)&&liveSessionResults.length?liveSessionResults:null;
  if(!sessionRows&&headless){
    sessionRows=runQualifyingSessionHeadless(simulated.gameState,{
      gp:targetGp,
      eligibleDriverIds,
      sessionWeather:weekendWeatherSession(simulated.gameState,current.id),
      rule:weekend.qualifying_rule_snapshot||resolveQualifyingRules(gs,targetGp),
      sessionIndex:Number(current.session_index)||1,
      sessionId:`${weekend.key}-${current.id}`,
    }).results;
  }
  if(!sessionRows)return simulated;
  const qualifying=qualifyingRowsFromSession(simulated.qualifying,sessionRows);
  if(qualifying===simulated.qualifying)return simulated;
  return {...simulated,qualifying,model:"rw2_session",modelVersion:1,source:"rw2_timed_session"};
}

export function completeQualifyingSession(gs,{gp,liveSessionResults=null,headlessSession=HEADLESS_QUALIFYING_SESSION_ENABLED}={}){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase!=="qualifying")return gs;
  const current=currentQualifyingSession(weekend);
  if(!current||current.status==="completed")return gs;

  const roundIndex=Number(weekend.roundIndex)||0;
  const targetGp=targetGpForWeekend(weekend,gp);
  const eligibleDriverIds=qualifyingEntrantsForSession(weekend,current);
  const simulated=timedSessionQualifying(gs,simulateQualifyingSession(gs,{
    roundIndex,
    gp:targetGp,
    raceEntryOverride:gs?.raceEntryState,
    sessionKey:`${weekend.key}-${current.id}`,
    eligibleDriverIds,
  }),{weekend,current,targetGp,eligibleDriverIds,liveSessionResults,headless:headlessSession});

  const sessionGameState=observeWeekendWeatherSession(
    applyQualifyingFatigue(simulated.gameState,simulated.qualifying,current.type),
    current.id
  );

  let normalized=simulated.qualifying.map((row,index)=>({
    position:Number(row.pos??index+1),
    driver_id:driverIdOf(row),
    team_id:teamForDriver(simulated.raceEntryState,driverIdOf(row)),
    performance:Number(row.performance||0),
    lap_time_ms:Number(row.lap_time_ms||0),
    laps:row.laps??null,
    best_sectors:row.best_sectors??null,
    wet_session:Boolean(row.wet_session),
    weather_state:row.weather_state??null,
    track_wetness:Number(row.track_wetness||0),
    track_grip:Number(row.track_grip||0),
    air_temp_c:Number(row.air_temp_c||0),
    track_temp_c:Number(row.track_temp_c||0),
  }));

  const rule=weekend.qualifying_rule_snapshot||resolveQualifyingRules(simulated.gameState,targetGp);
  let completedCurrent={
    ...current,
    status:"completed",
    completed_at:clampISO(gs?.currentDateISO),
    results:normalized,
  };

  const advanced=advancingDriverIds(completedCurrent,rule);
  if(current.type==="prequalifying"){
    const allowed=new Set(advanced);
    normalized=normalized.map((row)=>({...row,status:allowed.has(String(row.driver_id))?"ADVANCED":"DNPQ"}));
    completedCurrent={...completedCurrent,results:normalized};
  }else if(current.advance_count){
    const allowed=new Set(advanced);
    normalized=normalized.map((row)=>({...row,status:allowed.has(String(row.driver_id))?"ADVANCED":"ELIMINATED"}));
    completedCurrent={...completedCurrent,results:normalized};
  }

  let sessions=sessionWithPatch(weekend.sessions,current.id,completedCurrent);
  let interim={...weekend,sessions};

  const next=nextPendingCompetitiveSession(interim);
  if(next){
    const shouldRestrict=current.type==="prequalifying"||Boolean(current.advance_count);
    if(shouldRestrict){
      sessions=sessionWithPatch(sessions,next.id,{eligible_driver_ids:advanced});
      interim={...interim,sessions};
    }
    const phase="qualifying_wait";
    const qualifying={
      ...(weekend.qualifying||{}),
      source:simulated.source,
      model:simulated.model,
      model_version:simulated.modelVersion,
      status:"in_progress",
      completed_sessions:competitiveSessions(interim).filter((row)=>row.status==="completed").length,
      classification:weekend.qualifying?.classification||[],
    };
    return {
      ...sessionGameState,
      raceEntryState:simulated.raceEntryState,
      raceWeekendState:{
        ...interim,
        weekend_weather:sessionGameState?.raceWeekendState?.weekend_weather||interim.weekend_weather,
        phase,
        active_session_id:next.id,
        qualifying,
      },
    };
  }

  const classification=buildQualifyingClassification(interim,rule);
  const finalStatusByDriver=new Map(classification.map((row)=>[
    String(row?.driver_id??""),
    String(row?.status||"QUALIFIED").toUpperCase(),
  ]));
  // The final report is a weekend Qualifying classification, not merely the
  // last session order. In multi-session best-time formats a driver can be
  // slower in Q2 but still qualify thanks to a faster Q1 lap. Keep each
  // session's raw timing intact, but order the visible final report by the
  // authoritative combined classification and expose the real historical
  // status (QUALIFIED / DNQ / DNPQ) instead of the ambiguous "CUT".
  const currentResultByDriver=new Map(
    (completedCurrent.results||[]).map((row)=>[String(row?.driver_id??""),row])
  );
  const finalSessionResults=classification
    .filter((row)=>currentResultByDriver.has(String(row?.driver_id??"")))
    .map((classified,index)=>{
      const sessionRow=currentResultByDriver.get(String(classified.driver_id));
      return {
        ...sessionRow,
        position:index+1,
        session_position:Number(sessionRow?.position)||null,
        session_lap_time_ms:Number(sessionRow?.lap_time_ms)||null,
        lap_time_ms:Number(classified?.best_time_ms)||Number(sessionRow?.lap_time_ms)||0,
        best_session_id:classified?.best_session_id??null,
        status:String(classified?.status||"QUALIFIED").toUpperCase(),
        final_classification:true,
      };
    });
  completedCurrent={...completedCurrent,results:finalSessionResults};
  sessions=sessionWithPatch(sessions,current.id,completedCurrent);
  interim={...interim,sessions};

  const startingGrid=buildStartingGrid(
    {...interim,currentDateISO:gs?.currentDateISO},
    classification,
    weekend.grid_penalties||[]
  );
  startingGrid.generated_at=clampISO(gs?.currentDateISO);

  sessions=sessionWithPatch(sessions,"grid",{
    status:"completed",
    completed_at:clampISO(gs?.currentDateISO),
    results:startingGrid.rows,
  });

  const completedState={
    ...sessionGameState,
    raceEntryState:simulated.raceEntryState,
    raceWeekendState:{
      ...interim,
      weekend_weather:sessionGameState?.raceWeekendState?.weekend_weather||interim.weekend_weather,
      sessions,
      // Keep the final qualifying report visible until the player explicitly
      // continues to Strategy. The grid and strategy are already materialised,
      // but the UI remains on the just-completed session as a deliberate gate.
      phase:"qualifying_wait",
      active_session_id:current.id,
      qualifying:{
        ...(weekend.qualifying||{}),
        source:simulated.source,
        model:simulated.model,
        model_version:simulated.modelVersion,
        status:"completed",
        completed_at:clampISO(gs?.currentDateISO),
        strategy:rule.strategy,
        session_count:rule.session_count,
        max_starters:rule.max_starters,
        field_size:classification.length,
        cutoff_position:rule.max_starters,
        classification,
      },
      startingGrid,
      grid:startingGrid.rows,
    },
  };
  return refreshPlayerRaceStrategyFromForecast(completedState);
}

export async function completeRaceSession(gs,{gp}={}){
  const weekend=gs?.raceWeekendState;
  if(!weekend||weekend.phase!=="race")return gs;

  const targetGp=targetGpForWeekend(weekend,gp);
  const startingGridRows=weekend?.startingGrid?.rows||weekend?.grid||[];
  const expectedResultKey=String(
    weekend?.race_result_key||
    weekend?.key||
    `${Number(gs?.activeYear)||Number(weekend?.year)||Number(targetGp?.year)||"season"}_${Number(weekend?.round)||Number(weekend?.roundIndex)+1}_${gpId(targetGp,weekend?.roundIndex)}`
  );
  const archivedResult=(Array.isArray(gs?.results)?gs.results:[]).find(
    (result)=>String(result?.key||"")===expectedResultKey
  );

  // Recovery must win over stale live/runtime readiness. The tab-local
  // session journal can be older than the rolling Continue snapshot while
  // both still belong to the same career. If the official result is already
  // archived, restore Results without replaying any race/post-race effects.
  if(archivedResult){
    const sessions=sessionWithPatch(weekend.sessions,"race",{
      status:"completed",
      completed_at:clampISO(archivedResult?.dateISO||gs?.currentDateISO),
    });
    return {
      ...gs,
      raceWeekendState:{
        ...weekend,
        sessions,
        phase:"results",
        active_session_id:"race",
        practice:weekend.practice,
        qualifying:weekend.qualifying,
        startingGrid:weekend.startingGrid,
        grid:startingGridRows,
        race_strategy:{
          ...(weekend.race_strategy||{}),
          status:"completed",
          race_summary:archivedResult?.raceStrategy||weekend?.race_strategy?.race_summary||null,
        },
        race_result_key:archivedResult.key,
        race_completed_at:clampISO(archivedResult?.dateISO||gs?.currentDateISO),
      },
    };
  }

  if(!startingGridRows.length)return gs;

  const canonical=raceWeekendEngineVersion(weekend)===RACE_WEEKEND_ENGINES.RW2;
  const canonicalState=weekend?.canonical_race_runtime?.state||null;
  if(canonical){
    if(String(canonicalState?.status||"")!=="finished")return gs;
  }else if(weekend.live_race&&!liveRaceReadyToFinalize(gs)){
    return gs;
  }

  const raceRows=canonical
    ?projectCanonicalRaceStateToOfficialRows(gs,canonicalState)
    :(weekend.live_race?finalizedLiveRaceRows(gs):null);
  const raceContextOverride=canonical
    ?canonicalRacePostRaceContext(gs,canonicalState)
    :null;
  const next=await runRaceWeekend(gs,{
    roundIndex:Number(weekend.roundIndex)||0,
    gp:targetGp,
    startingGridOverride:startingGridRows,
    qualifyingClassificationOverride:weekend.qualifying?.classification||[],
    raceEntryOverride:gs?.raceEntryState,
    raceOverride:raceRows,
    raceContextOverride,
  });
  const sessions=sessionWithPatch(weekend.sessions,"race",{
    status:"completed",
    completed_at:clampISO(next?.currentDateISO),
  });
  return {
    ...next,
    // Player identity is a career invariant. Preserve the exact team object
    // across race finalisation so shell branding cannot disappear in Results.
    team:gs?.team??next?.team,
    raceWeekendState:{
      ...weekend,
      sessions,
      phase:"results",
      active_session_id:"race",
      practice:weekend.practice,
      qualifying:weekend.qualifying,
      startingGrid:weekend.startingGrid,
      grid:startingGridRows,
      race_strategy:{
        ...(weekend.race_strategy||{}),
        status:"completed",
        race_summary:next?.lastRace?.strategySummary||null,
      },
      race_result_key:next?.lastRace?.resultKey||null,
      race_completed_at:clampISO(next?.currentDateISO),
    },
  };
}
