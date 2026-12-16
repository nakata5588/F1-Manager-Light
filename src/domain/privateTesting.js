// src/domain/privateTesting.js
// Private testing between Grands Prix. A test costs money and mileage and
// gives the team knowledge of a circuit (the engineer's first setup proposal
// at that circuit's weekend is closer, and practice gets further) and
// technical knowledge (the development ledger in technicalKnowledge.js).
//
// Rules by era:
//   up to 2004   in-season private testing is free of limits beyond budget
//   2005-2008    the teams' testing agreement: 30,000 km a season
//   from 2009    in-season testing is banned
// The game also allows at most three test days in each gap between two
// Grands Prix, and none during a race weekend.
//
// State: gs.privateTesting = {
//   version, season, km_used, days_used,
//   gaps: {[gapKey]: days},              days used in each gap this season
//   track_knowledge: {[trackId]: {level, year, last_test}},
//   history: [...last 40 tests],
// }
// Only the player's team tests: AI teams keep the calibrated weekend model.

import { applyTechnicalKnowledgeGains } from "./technicalKnowledge.js";
import { applyFinanceTransaction, teamBudgetAvailable } from "./teamFinance.js";
import { financeEraDefaults } from "./seasonRules.js";
import { activeTestDriverContracts, testDriverDevelopmentProfile } from "./developmentTesting.js";
import { activeDriverContracts } from "./driverContracts.js";
import { driverCondition } from "./driverRating.js";
import { applyMentalStateDeltaToCondition, appendDriverMentalStateLog } from "./driverMentalState.js";
import { createRng, getSaveSeed } from "../core/random.js";

const text=(value)=>String(value??"");
const unwrap=(value)=>(value&&typeof value==="object"&&"result" in value)?value.result:value;
const num=(value,fallback=0)=>{
  const raw=unwrap(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,num(value,min)));
const round=(value,digits=1)=>Number(num(value,0).toFixed(digits));
const dateOnly=(value)=>text(value).slice(0,10);

export const MAX_TEST_DAYS_PER_GAP=3;

export const TEST_PROGRAMMES=Object.freeze({
  setup:Object.freeze({
    id:"setup",label:"Setup and circuit",kmPerDay:350,trackGain:18,
    knowledge:Object.freeze([{area:"chassis",gain:0.25}]),
    hint:"Long setup sweeps at the circuit: the most circuit knowledge for its Grand Prix.",
  }),
  development:Object.freeze({
    id:"development",label:"Parts evaluation",kmPerDay:450,trackGain:7,
    knowledge:Object.freeze([{area:"aero",gain:0.6},{area:"chassis",gain:0.5}]),
    hint:"New parts and back-to-back comparisons: technical knowledge for development.",
  }),
  reliability:Object.freeze({
    id:"reliability",label:"Endurance run",kmPerDay:750,trackGain:9,
    knowledge:Object.freeze([{area:"reliability",gain:0.9},{area:"cooling",gain:0.25},{area:"powertrain",gain:0.2}]),
    hint:"Race distances and more: reliability knowledge, the most mileage.",
  }),
});

/** Private testing rules for a season. */
export function privateTestingRulesForYear(yearInput){
  const year=num(yearInput,1980);
  if(year>=2009)return {year,allowed:false,max_km:0,
    note:"In-season testing is banned from 2009."};
  if(year>=2005)return {year,allowed:true,max_km:30000,
    note:"Testing agreement: 30,000 km a season."};
  return {year,allowed:true,max_km:null,
    note:"No testing limit beyond the budget."};
}

/** Cost of one test day for the season, in the game's USD. */
export function testDayCost(yearInput){
  const scale=num(financeEraDefaults(num(yearInput,1980))?.sponsor_scale,1);
  return Math.round(60000*Math.max(0.1,scale)/1000)*1000;
}

function yearOf(gs){
  return num(gs?.activeYear,num(text(gs?.currentDateISO).slice(0,4),1980));
}

function gpDate(gp){
  return dateOnly(unwrap(gp?.dateISO)||unwrap(gp?.race_date)||unwrap(gp?.date)||"");
}

export function gpTrackId(gp){
  return text(unwrap(gp?.track_id));
}

/** Index of the next Grand Prix on the calendar (race date today or later), or -1. */
export function nextGrandPrixIndex(gs){
  const today=dateOnly(gs?.currentDateISO);
  const calendar=Array.isArray(gs?.calendar)?gs.calendar:[];
  return calendar.findIndex((gp)=>gpDate(gp)&&gpDate(gp)>=today);
}

function gapKey(gs){
  return `${yearOf(gs)}:${nextGrandPrixIndex(gs)}`;
}

/** The testing ledger for the current season (season counters reset). */
export function privateTestingState(gs){
  const raw=gs?.privateTesting&&typeof gs.privateTesting==="object"?gs.privateTesting:{};
  const year=yearOf(gs);
  const sameSeason=num(raw.season,NaN)===year;
  return {
    version:1,
    season:year,
    km_used:sameSeason?num(raw.km_used,0):0,
    days_used:sameSeason?num(raw.days_used,0):0,
    gaps:sameSeason&&raw.gaps&&typeof raw.gaps==="object"?{...raw.gaps}:{},
    track_knowledge:raw.track_knowledge&&typeof raw.track_knowledge==="object"?{...raw.track_knowledge}:{},
    history:Array.isArray(raw.history)?raw.history.slice(-40):[],
  };
}

/**
 * Circuit knowledge from testing for a track this season (0-100). Knowledge
 * from an earlier season is worth half per year: the car has changed.
 */
export function trackTestKnowledge(gs,trackId){
  const row=privateTestingState(gs).track_knowledge?.[text(trackId)];
  if(!row)return 0;
  const age=Math.max(0,yearOf(gs)-num(row.year,yearOf(gs)));
  return round(clamp(num(row.level,0)*Math.pow(0.5,age),0,100),1);
}

/** Drivers the player can send testing: test drivers first, then race drivers. */
export function testDriverOptions(gs){
  const teamId=text(gs?.team?.team_id??gs?.team?.id);
  const drivers=Array.isArray(gs?.drivers)?gs.drivers:[];
  const nameOf=(id)=>{
    const row=drivers.find((driver)=>text(driver?.driver_id??driver?.id)===text(id));
    return row?.display_name||row?.name||text(id);
  };
  const options=[];
  const seen=new Set();
  for(const contract of activeTestDriverContracts(gs,teamId)){
    const id=text(contract?.driver_id??contract?.person_id);
    if(!id||seen.has(id))continue;
    seen.add(id);
    options.push({driver_id:id,name:nameOf(id),role:"test"});
  }
  // Race drivers under contract this season (race entries first, so the
  // weekend line-up comes before anyone else).
  const entries=Array.isArray(gs?.raceEntryState?.entries)?gs.raceEntryState.entries:[];
  const raceIds=entries.filter((row)=>text(row?.team_id)===teamId).map((row)=>text(row?.driver_id));
  const contracted=activeDriverContracts(gs,{teamId,raceOnly:true})
    .map((row)=>text(row?.driver_id??row?.person_id));
  for(const id of [...raceIds,...contracted]){
    if(!id||seen.has(id))continue;
    seen.add(id);
    options.push({driver_id:id,name:nameOf(id),role:"race"});
  }
  return options;
}

/** Whether a test can be booked now, and why not. */
export function privateTestAvailability(gs,{days=1,programmeId="setup"}={}){
  const year=yearOf(gs);
  const rules=privateTestingRulesForYear(year);
  const ledger=privateTestingState(gs);
  const programme=TEST_PROGRAMMES[text(programmeId)]||TEST_PROGRAMMES.setup;
  const dayCount=Math.max(1,Math.round(num(days,1)));
  const gapUsed=num(ledger.gaps[gapKey(gs)],0);
  const cost=testDayCost(year)*dayCount;
  const budget=teamBudgetAvailable(gs,gs?.team?.team_id??gs?.team?.id);
  const km=programme.kmPerDay*dayCount;
  const weekend=gs?.raceWeekendState;
  let reason=null;
  if(!rules.allowed)reason=rules.note;
  else if(weekend&&text(weekend.phase)!=="completed")reason="Not during a race weekend.";
  else if(nextGrandPrixIndex(gs)<0)reason="The season's Grands Prix are over.";
  else if(gapUsed+dayCount>MAX_TEST_DAYS_PER_GAP)reason=`At most ${MAX_TEST_DAYS_PER_GAP} test days before each Grand Prix (${gapUsed} used).`;
  else if(rules.max_km!=null&&ledger.km_used+km>rules.max_km)reason=`The season's ${rules.max_km.toLocaleString("en-US")} km would be exceeded (${ledger.km_used.toLocaleString("en-US")} km used).`;
  else if(Number.isFinite(budget)&&budget<cost)reason="Not enough budget.";
  return {
    allowed:!reason,
    reason,
    rules,
    cost,
    km,
    days:dayCount,
    days_left_in_gap:Math.max(0,MAX_TEST_DAYS_PER_GAP-gapUsed),
    km_used:ledger.km_used,
  };
}

/**
 * Runs a private test: costs budget, adds circuit and technical knowledge,
 * tires a race driver (a contracted test driver spares them and learns more).
 * Repeatable outcome (seeded by the save, date and test). Returns
 * {gameState, report}; gameState is unchanged when the test is not allowed.
 */
export function runPrivateTest(gs,{trackId,programmeId="setup",days=1,driverId=null}={}){
  const availability=privateTestAvailability(gs,{days,programmeId});
  const programme=TEST_PROGRAMMES[text(programmeId)];
  const track=text(trackId);
  if(!availability.allowed||!programme||!track)return {gameState:gs,report:{ok:false,reason:availability.reason||"Choose a circuit and a programme."}};
  const teamId=text(gs?.team?.team_id??gs?.team?.id);
  const options=testDriverOptions(gs);
  const driver=options.find((row)=>row.driver_id===text(driverId))||options[0]||null;
  const year=yearOf(gs);
  const date=dateOnly(gs?.currentDateISO);
  const ledger=privateTestingState(gs);
  const testIndex=ledger.history.length+ledger.days_used;
  const testId=`test_${year}_${date}_${testIndex}`;

  // A contracted test driver brings his development feedback; a race driver
  // learns the car as well but gets tired.
  const profile=driver?.role==="test"?testDriverDevelopmentProfile(gs,teamId):null;
  const driverMultiplier=profile?num(profile.performanceMultiplier,1):1;

  // One incident chance per day: a costly repair and a lost half day.
  // createRng mixes the seed: a bare string hash of seeds that differ only
  // in the last character gives nearly the same number for every day.
  const unit=(salt)=>createRng(`${getSaveSeed(gs)}:${testId}:${salt}`).next();
  let incidents=0;
  for(let day=0;day<availability.days;day++)if(unit(`incident:${day}`)<0.07)incidents+=1;
  const effectiveDays=availability.days-incidents*0.5;

  // Circuit knowledge, with diminishing returns.
  const before=trackTestKnowledge(gs,track);
  let level=before;
  for(let day=0;day<effectiveDays;day+=1){
    const share=Math.min(1,effectiveDays-day);
    level+=programme.trackGain*driverMultiplier*share*(1-level/100);
  }
  level=round(clamp(level,0,100),1);

  const cost=availability.cost;
  const repairCost=Math.round(testDayCost(year)*0.4*incidents);
  let next=applyFinanceTransaction(gs,{
    teamId,
    amount:-(cost+repairCost),
    category:"Testing",
    desc:`Private test: ${availability.days} day${availability.days>1?"s":""} (${programme.label})${incidents?`, ${incidents} incident${incidents>1?"s":""}`:""}`,
    sig:testId,
    source:"private_test",
    sourceId:testId,
  });

  const gains=programme.knowledge.map((row)=>({area:row.area,gain:row.gain*effectiveDays*driverMultiplier}));
  next=applyTechnicalKnowledgeGains(next,gains,{teamId,eventId:testId,dateISO:date,source:"testing"});

  let fatigue=0;
  if(driver&&driver.role==="race"){
    fatigue=round(2*availability.days,1);
    const current=driverCondition(next,driver.driver_id);
    const after=applyMentalStateDeltaToCondition(current,{fatigue});
    next={
      ...next,
      driverAttributes:{...(next?.driverAttributes||{}),[driver.driver_id]:after},
      driverMentalStateLog:appendDriverMentalStateLog(next?.driverMentalStateLog||{},driver.driver_id,{
        before:current,after,source:"private_test",reason:"Private test",dateISO:date,meta:{days:availability.days},
      }),
    };
  }

  const km=Math.round(programme.kmPerDay*effectiveDays);
  const report={
    ok:true,
    id:testId,
    date,
    year,
    track_id:track,
    programme_id:programme.id,
    programme_label:programme.label,
    days:availability.days,
    driver_id:driver?.driver_id||null,
    driver_name:driver?.name||null,
    driver_role:driver?.role||null,
    km,
    cost,
    repair_cost:repairCost,
    incidents,
    track_knowledge_before:before,
    track_knowledge_after:level,
    technical_gains:gains.map((row)=>({area:row.area,gain:round(row.gain,2)})),
    fatigue,
  };
  const testing={
    ...ledger,
    km_used:ledger.km_used+km,
    days_used:ledger.days_used+availability.days,
    gaps:{...ledger.gaps,[gapKey(gs)]:num(ledger.gaps[gapKey(gs)],0)+availability.days},
    track_knowledge:{...ledger.track_knowledge,[track]:{level,year,last_test:date}},
    history:[...ledger.history,report].slice(-40),
  };
  return {gameState:{...next,privateTesting:testing},report};
}

/** Circuit knowledge the player's cars bring to this weekend's practice. */
export function weekendTrackTestKnowledge(gs,weekend=gs?.raceWeekendState){
  return trackTestKnowledge(gs,weekend?.track_id);
}
