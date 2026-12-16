// src/domain/driverPerformance.js
import { driverCondition, fatiguePenalty } from "./driverRating.js";
import { teamCarPerformance } from "./carPerformance.js";
import { trackSensitiveUpgradeModifier } from "./carCharacteristics.js";
import { setupTrimOffsets } from "./parcFerme.js";

const clamp=(v,min=0,max=100)=>Math.max(min,Math.min(max,Number(v)||0));
const n=(v,fb=50)=>{const x=Number(v);return Number.isFinite(x)?x:fb;};

function availabilityRecord(gs,driverId){
  const source=gs?.driverAvailability;
  if(Array.isArray(source))return source.find((row)=>String(row?.driver_id??row?.id??"")===String(driverId??""))||null;
  return source&&typeof source==="object"?source[String(driverId??"")]||null:null;
}

export function medicalPerformancePenalty(gs,driverId){
  const row=availabilityRecord(gs,driverId);
  if(!row)return 0;
  const status=String(row?.status||"").toLowerCase();
  if(!["limited","fit_with_injury","restricted"].includes(status))return 0;
  const configured=Number(row?.performancePenalty??row?.performance_penalty);
  if(Number.isFinite(configured))return Math.max(0,Math.min(5,configured));
  const severity=String(row?.severity||"minor").toLowerCase();
  return severity==="minor"?1.5:severity==="moderate"?3:0;
}

export function conditionModifierBreakdown(gs,driverId){
  const c=driverCondition(gs,driverId)||{};
  const confidence=n(c.confidence,50);
  const morale=n(c.morale,50);
  const fatigue=n(c.fatigue,0);
  const preparation=n(c.preparation,50);
  const confidenceEffect=(confidence-50)*0.050;
  const moraleEffect=(morale-50)*0.030;
  const preparationEffect=(preparation-50)*0.040;
  const fatigueCost=fatiguePenalty(gs,driverId);
  const medicalCost=medicalPerformancePenalty(gs,driverId);
  const raw=confidenceEffect+moraleEffect+preparationEffect-fatigueCost-medicalCost;
  return {
    confidence,
    morale,
    fatigue,
    preparation,
    confidenceEffect,
    moraleEffect,
    preparationEffect,
    fatigueEffect:-fatigueCost,
    medicalEffect:-medicalCost,
    total:Math.max(-12,Math.min(6,raw)),
  };
}

export function conditionModifier(gs,driverId){
  return conditionModifierBreakdown(gs,driverId).total;
}

export function qualifyingDriverScore(rating,gs,driverId){
  const r=rating||{};
  const score=
    n(r.pace,60)*0.30+
    n(r.qualifying,r.pace??60)*0.36+
    n(r.consistency,60)*0.08+
    n(r.pressure_handling,60)*0.10+
    n(r.adaptability,60)*0.06+
    n(r.mentality,60)*0.05+
    n(r.current_ability,60)*0.05;
  return clamp(score+conditionModifier(gs,driverId));
}

export function raceDriverScore(rating,gs,driverId){
  const r=rating||{};
  const score=
    n(r.pace,60)*0.20+
    n(r.racecraft,60)*0.18+
    n(r.consistency,60)*0.15+
    n(r.tire_management,60)*0.10+
    n(r.race_intelligence,60)*0.10+
    n(r.start_launch,60)*0.06+
    n(r.mentality,60)*0.06+
    n(r.pressure_handling,60)*0.05+
    n(r.adaptability,60)*0.05+
    n(r.current_ability,60)*0.05;
  return clamp(score+conditionModifier(gs,driverId));
}

export function wetDriverModifier(rating){
  const wet=n(rating?.wet_skill,50);
  const adapt=n(rating?.adaptability,50);
  return ((wet-50)*0.10)+((adapt-50)*0.04);
}

function teamSynergyModifier(gs){
  const value=Number(gs?.meta?.team?.synergy ?? 0);
  if(!Number.isFinite(value))return 0;
  return Math.max(-1.5,Math.min(1.5,value*0.03));
}


function practiceResult(gs,driverId){
  return (gs?.raceWeekendState?.practice?.results||[]).find(
    (row)=>String(row?.driver_id??"")===String(driverId??"")
  )||null;
}

export function practicePerformanceModifier(gs,driverId,session){
  const row=practiceResult(gs,driverId);
  if(!row)return 0;
  const quality=n(row.setup_quality,50);
  const qualityModifier=(quality-50)*(session==="qualifying"?0.050:0.035);
  const programmeBonus=session==="qualifying"
    ?n(row.qualifying_bonus,0)
    :n(row.race_bonus,0);
  return Math.max(-3,Math.min(4,qualityModifier+programmeBonus));
}

export function practiceWeekendImpact(gs,driverId){
  const row=practiceResult(gs,driverId);
  if(!row)return {qualifying:0,race:0,setupQuality:null,setupKnowledge:null,qualifyingBonus:0,raceBonus:0};
  return {
    qualifying:practicePerformanceModifier(gs,driverId,"qualifying"),
    race:practicePerformanceModifier(gs,driverId,"race"),
    setupQuality:n(row.setup_quality,50),
    setupKnowledge:n(row.setup_knowledge,50),
    qualifyingBonus:n(row.qualifying_bonus,0),
    raceBonus:n(row.race_bonus,0),
  };
}

export function combinedQualifyingPerformance({gs,driver,rating,teamId,wet=false,gp=null,track=null}){
  const driverScore=qualifyingDriverScore(rating,gs,driver?.driver_id);
  const car=teamCarPerformance(gs,teamId,driver?.driver_id);
  const wetMod=wet?wetDriverModifier(rating):0;
  const synergy=teamSynergyModifier(gs);
  // Car matters slightly more than driver over a single lap.
  const practice=practicePerformanceModifier(gs,driver?.driver_id,"qualifying");
  const trackFit=trackSensitiveUpgradeModifier(gs,{teamId,driverId:driver?.driver_id,gp,track}).modifier;
  // Parc fermé setup trim: car rating points, weighted like the car.
  const trim=setupTrimOffsets(gs,driver?.driver_id).qualifying;
  return driverScore*0.47+(car.qualifying+trim)*0.53+wetMod+synergy+practice+trackFit;
}

export function combinedRacePerformance({gs,driver,rating,teamId,wet=false,gp=null,track=null}){
  const driverScore=raceDriverScore(rating,gs,driver?.driver_id);
  const car=teamCarPerformance(gs,teamId,driver?.driver_id);
  const wetMod=wet?wetDriverModifier(rating):0;
  const synergy=teamSynergyModifier(gs);
  const practice=practicePerformanceModifier(gs,driver?.driver_id,"race");
  const trackFit=trackSensitiveUpgradeModifier(gs,{teamId,driverId:driver?.driver_id,gp,track}).modifier;
  const trim=setupTrimOffsets(gs,driver?.driver_id).race;
  return driverScore*0.52+(car.race+trim)*0.48+wetMod+synergy+practice+trackFit;
}
