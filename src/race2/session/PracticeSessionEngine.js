// src/race2/session/PracticeSessionEngine.js
// Practice on the RW2 session core: run programmes, setup changes in the
// garage, circuit knowledge, driver feedback and driver confidence.
//
// What practice gives the weekend (raceWeekendState.car_setups[driverId]):
//  - the setup the team settled on (physical effect in qualifying and race);
//  - setup knowledge (how close the engineer's proposals get);
//  - race knowledge from long runs: without it the setup only partly suits
//    race conditions (full fuel, worn tyres), so practice weighs strongly on
//    qualifying and less on the race;
//  - driver confidence, which steadies the driver in the following sessions.

import {
  createSessionState,
} from "../core/SessionSimulation.js";
import { buildQualifyingSessionInput } from "./QualifyingSessionEngine.js";
import {
  engineerSetupProposal,
  feedbackSetupProposal,
  setupControlsForYear,
  setupFeedback,
  setupQuality,
  trackSetupOptimum,
} from "../../domain/carSetup.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
const round=(value,digits=1)=>Number(finite(value,0).toFixed(digits));

/**
 * Run programmes: laps of work, fuel carried and what each one teaches.
 * `setup` and `race` are knowledge gained per timed lap (before diminishing
 * returns); `confidence` is driver confidence per lap.
 */
export const PRACTICE_RUN_PROGRAMMES=Object.freeze({
  installation:Object.freeze({id:"installation",label:"Installation lap",flyingLaps:1,fuelLaps:3,setup:2,race:0,confidence:1}),
  setup:Object.freeze({id:"setup",label:"Setup work",flyingLaps:4,fuelLaps:6,setup:5,race:0.5,confidence:1.2}),
  long_run:Object.freeze({id:"long_run",label:"Long run (race fuel)",flyingLaps:10,fuelLaps:14,setup:1,race:4,confidence:0.8}),
  quali_sim:Object.freeze({id:"quali_sim",label:"Qualifying simulation",flyingLaps:2,fuelLaps:3,setup:1.5,race:0,confidence:2.5}),
});

// Knowledge a team starts the weekend with on a circuit it has not run on yet.
export const PRACTICE_BASE_KNOWLEDGE=25;

export function practiceSessionDurationMs(weekend){
  return Math.max(15,finite(weekend?.managed_practice?.duration_minutes,60))*60000;
}

export function createPracticeSession(gs,{gp=null,sessionWeather=null,sessionId=null,durationMs=null}={}){
  const input=buildQualifyingSessionInput(gs,{gp,sessionWeather});
  return createSessionState(input,{
    kind:"practice",
    sessionId:sessionId??"practice",
    durationMs:durationMs??practiceSessionDurationMs(gs?.raceWeekendState),
    playerTeamId:gs?.team?.team_id??gs?.team?.id??null,
  });
}

/** Release options for a programme (merged into the session_release command). */
export function practiceRunPatch(programmeId){
  const programme=PRACTICE_RUN_PROGRAMMES[programmeId]||PRACTICE_RUN_PROGRAMMES.setup;
  return {flyingLaps:programme.flyingLaps,fuelLaps:programme.fuelLaps,tyre:"new",programme:programme.id};
}

/** Set a car's setup while it is in the garage. Returns the new state. */
export function setPracticeCarSetup(state,carId,values){
  if(!state)return state;
  let changed=false;
  const cars=(state.cars||[]).map((car)=>{
    if(String(car?.carId)!==String(carId))return car;
    if(String(car?.session?.phase||"garage")!=="garage")return car;
    changed=true;
    return {
      ...car,
      performance:{
        ...(car.performance||{}),
        car:{...(car.performance?.car||{}),setup:{...(car.performance?.car?.setup||{}),values:{...values}}},
      },
    };
  });
  return changed?{...state,cars}:state;
}

/** Initial practice record for one of the player's cars (`testKnowledge`: from private testing). */
export function initialPracticeRecord(state,car,{previous=null,seed="practice",testKnowledge=0}={}){
  const year=state?.track?.year??state?.year;
  const optimum=trackSetupOptimum(state?.track);
  // Private testing at the circuit raises the knowledge the weekend starts with.
  const knowledge=finite(previous?.knowledge,Math.max(PRACTICE_BASE_KNOWLEDGE,clamp(testKnowledge,0,100)));
  const proposal=engineerSetupProposal(optimum,year,{knowledge,seed:`${seed}:${car?.driverId}:${Math.round(knowledge)}`});
  return {
    driverId:car?.driverId,
    knowledge,
    raceKnowledge:finite(previous?.race_knowledge,0),
    confidence:finite(previous?.confidence,50),
    laps:0,
    runs:[],
    proposal,
    values:previous?.values?{...previous.values}:{...proposal},
  };
}

const gain=(current,perLap,laps)=>{
  let value=current;
  for(let index=0;index<laps;index++)value+=perLap*(1-value/100);
  return clamp(value,0,100);
};

/**
 * Record a finished run: knowledge, confidence, driver feedback and the
 * engineer's next proposal (from that feedback, see feedbackSetupProposal).
 */
export function recordPracticeRun(record,{state,car,programmeId,timedLaps,bestLapMs,technicalFeedback=60,engineerSkill=60,seed="practice"}){
  const programme=PRACTICE_RUN_PROGRAMMES[programmeId]||PRACTICE_RUN_PROGRAMMES.setup;
  const year=state?.track?.year??state?.year;
  const optimum=trackSetupOptimum(state?.track);
  const laps=Math.max(0,Math.round(finite(timedLaps,0)));
  const quality=setupQuality(record.values,optimum,year);
  const knowledge=gain(record.knowledge,programme.setup*(0.8+technicalFeedback/250),laps);
  const raceKnowledge=gain(record.raceKnowledge,programme.race,laps);
  // Confidence rises with laps on a good car and falls on a poor setup.
  const confidence=clamp(record.confidence+laps*programme.confidence*(quality-0.45)*2,0,100);
  const feedback=laps>0?setupFeedback(record.values,optimum,year,{technicalFeedback}):[];
  // After running, the engineer works from what the driver felt on the
  // setup he just drove; without laps there is nothing new to go on.
  const proposal=laps>0
    ?feedbackSetupProposal(record.values,optimum,year,{
      technicalFeedback,engineerSkill,knowledge,
      seed:`${seed}:${car?.driverId}:${record.runs.length+1}`,
    })
    :record.proposal??engineerSetupProposal(optimum,year,{knowledge,seed:`${seed}:${car?.driverId}:${Math.round(knowledge)}`});
  return {
    ...record,
    knowledge:round(knowledge),
    raceKnowledge:round(raceKnowledge),
    confidence:round(confidence),
    laps:record.laps+laps,
    proposal,
    runs:[...record.runs,{
      programme:programme.id,
      timedLaps:laps,
      bestLapMs:bestLapMs??null,
      quality:round(quality*100),
      feedback:feedback.map((row)=>row.text),
      values:{...record.values},
    }],
  };
}

/** Setup summary stored on the weekend for qualifying and the race. */
export function practiceSetupForWeekend(record,state){
  const year=state?.track?.year??state?.year;
  const optimum=trackSetupOptimum(state?.track);
  const values={};
  for(const id of setupControlsForYear(year))values[id]=Math.round(clamp(record?.values?.[id],0,100));
  return {
    values,
    quality:round(setupQuality(values,optimum,year)*100),
    knowledge:round(record?.knowledge),
    race_knowledge:round(record?.raceKnowledge),
    confidence:round(record?.confidence),
    // Share of the setup gain that survives race conditions.
    race_weight:round(0.5+0.5*clamp(record?.raceKnowledge,0,100)/100,3),
    laps:record?.laps??0,
    source:"live_practice",
  };
}

/**
 * Finish practice from a live session: the weekend's usual practice outcome
 * (programmes, fatigue, wear) plus the setup, knowledge and confidence each
 * of the player's cars earned on track.
 */
export function completeLivePracticeSession(gs,{gp=null,state=null,records={}}={},completePracticeSession){
  const next=completePracticeSession(gs,{gp});
  if(next===gs||!next?.raceWeekendState)return next;
  const carSetups={...(next.raceWeekendState.car_setups||{})};
  for(const record of Object.values(records||{})){
    if(!record?.driverId)continue;
    carSetups[String(record.driverId)]=practiceSetupForWeekend(record,state);
  }
  return {...next,raceWeekendState:{...next.raceWeekendState,car_setups:carSetups}};
}
