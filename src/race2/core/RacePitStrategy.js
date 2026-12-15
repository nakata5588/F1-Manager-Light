// src/race2/core/RacePitStrategy.js
// RW8.14K1 / RW11D: canonical pit-strategy planner + live strategy forecast.
//
// Strategy owns the decision and forecast. RacePitStops remains execution-only,
// while Race View only projects the canonical fields stored here.

import {
  pitLaneLossMultiplierForRaceControl,
  pitLaneLossSeconds,
  pitRefuelServiceSecondsForYear,
} from "../../domain/racePitModel.js";
import { aiPitRepairDecision } from "../../engine/AIPitRepairEngine.js";
import { tyreWeatherPenaltyForWetness } from "../../engine/TyreCrossoverEngine.js";
import { tyreConditionEffects } from "../../domain/raceTyreModel.js";
import {
  buildRaceClassification,
  canonicalTimingReferenceSpeedMs,
} from "./RaceClassification.js";
import { canonicalProjectedTyreWearPerLap } from "./RaceResources.js";
import { seasonRaceRules } from "../../domain/seasonRules.js";

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
const round=(value,digits=3)=>{
  const parsed=finite(value,null);
  return parsed==null?null:Number(parsed.toFixed(digits));
};
const text=(value)=>String(value??"").trim().toLowerCase();

function lapLimitFor(state){
  return Math.max(1,Math.round(finite(state?.session?.lapLimit,state?.track?.laps??1)));
}

function currentLapFor(car){
  return Math.max(1,Math.round(finite(car?.lap,finite(car?.completedLaps,0)+1)));
}

function remainingLapsFor(state,car){
  return Math.max(0,lapLimitFor(state)-currentLapFor(car)+1);
}

export function nextReachablePitLap(state,car){
  const length=Math.max(1,finite(state?.track?.lengthM,1));
  const absolute=Math.max(0,finite(car?.absoluteDistanceM,0));
  const currentLap=Math.max(1,Math.floor(absolute/length)+1);
  const entry=finite(state?.track?.pitLane?.entryM,null);
  const currentEntry=entry==null
    ?currentLap*length
    :(currentLap-1)*length+entry;
  const target=absolute<currentEntry-1e-6
    ?currentLap
    :currentLap+1;
  const limit=lapLimitFor(state);
  return target<=limit?target:null;
}

function weatherTyreCategory(state){
  const weather=text(
    state?.weatherState?.state
    ??state?.weatherState?.current?.state
    ??state?.trackState?.weatherState
  );
  const wetness=finite(
    state?.weatherState?.track_wetness
    ??state?.trackState?.wetness,
    null
  );
  // Weather describes rainfall, not the amount of water already on the road.
  // Use measured surface wetness when available; weather names are a fallback
  // for old saves without a surface model.
  if(wetness!=null){
    if(wetness>=0.72)return "wet";
    if(wetness>=0.22)return "intermediate";
    return "dry";
  }
  if(["heavy_rain","storm"].includes(weather))return "wet";
  if(["light_rain","wetting","drying","drizzle_drying"].includes(weather))return "intermediate";
  return "dry";
}

function bestAvailableTyre(car,category,{allowSameId=false}={}){
  const currentId=String(car?.tyre?.tyre_id??"");
  const exact=(car?.resources?.availableTyres||[])
    .filter((row)=>text(row?.category||"dry")===category&&(allowSameId||String(row?.tyre_id??"")!==currentId))
    .sort((a,b)=>
      finite(b?.grip_index,75)-finite(a?.grip_index,75)||
      finite(a?.wear_rate,0.018)-finite(b?.wear_rate,0.018)||
      String(a?.tyre_id??"").localeCompare(String(b?.tyre_id??""))
    );
  return exact[0]??null;
}

function expectedPitLossSeconds(state,car,{tyreChange=true}={}){
  const laneLoss=Math.max(0,pitLaneLossSeconds(state?.track,24))*
    pitLaneLossMultiplierForRaceControl(state?.raceControlState?.mode);
  const crew=car?.resources?.pitCrew||{};
  const service=tyreChange
    ?Math.max(2,finite(crew?.avg_time_s,6.8))
    :0;
  return round(laneLoss+service,3);
}

function repairDecisionFor(state,car,{window=null,nextTyre=null,position=null,fieldSize=20}={}){
  const damage=car?.damage;
  const observed=Array.isArray(damage?.damaged_components)
    ?damage.damaged_components.map(String).filter(Boolean)
    :[];
  if(!damage||!observed.length)return null;

  const strategy=car?.resources?.strategy||{};
  const currentLap=currentLapFor(car);
  const stopLap=window
    ?Math.max(currentLap,Math.round(finite(window?.recommended_lap,currentLap)))
    :currentLap;
  const remainingAtService=Math.max(
    0,
    remainingLapsFor(state,car)-Math.max(0,stopLap-currentLap)
  );
  const crew=car?.resources?.pitCrew||{};
  const crewServiceS=Math.max(2,finite(crew?.avg_time_s,6.8));
  const tyreChange=Boolean(window&&(nextTyre?.tyre_id??strategy?.nextTyreId));
  const refuel=Boolean(
    car?.resources?.refuellingDeferred&&strategy?.refuelRequested
  );
  const year=finite(state?.track?.year,1980);

  return aiPitRepairDecision({
    year,
    damageState:damage,
    remainingLaps:remainingAtService,
    alreadyStopping:Boolean(window),
    tyreChange,
    tyreServiceS:tyreChange?crewServiceS:0,
    refuel,
    fuelServiceS:refuel?pitRefuelServiceSecondsForYear(year):0,
    crewFactor:clamp(crewServiceS/6.8,0.82,1.20),
    pitLaneLossS:pitLaneLossSeconds(state?.track,24),
    controlType:state?.raceControlState?.mode??"GREEN",
    raceIntelligence:finite(car?.performance?.driver?.raceIntelligence,60),
    aggression:finite(car?.performance?.driver?.aggression,50),
    trackOvertakingDifficulty:finite(state?.track?.traits?.overtakingDifficulty,50),
    position,
    fieldSize,
  });
}

function pitWindowFor(state,car){
  const currentLap=currentLapFor(car);
  const limit=lapLimitFor(state);
  const remaining=remainingLapsFor(state,car);
  const reachable=nextReachablePitLap(state,car);
  if(reachable==null||remaining<=2)return null;

  const currentCategory=text(car?.tyre?.category||"dry");
  const wetness=finite(state?.weatherState?.track_wetness??state?.trackState?.wetness,null);
  if(wetness==null){
    // Compatibility with legacy saves lacking a measured surface.
    const targetCategory=weatherTyreCategory(state);
    if(currentCategory!==targetCategory&&bestAvailableTyre(car,targetCategory)){
      return {
        from_lap:reachable,to_lap:Math.min(limit,reachable+1),
        recommended_lap:reachable,reason:"weather",target_category:targetCategory,
      };
    }
  }else{
    // Evaluate every available weather compound against the current tyre using
    // the same continuous wetness/pace penalty model as the race-strategy engine.
    // Weather labels alone never force a stop; only observed wetness and its
    // measured trend enter the projection (not the hidden future weather).
    const delta=clamp(finite(state?.weatherState?.wetness_delta??state?.trackState?.wetnessDelta,0),-0.08,0.08);
    const horizon=Math.min(12,remaining);
    const projectedWetness=Array.from({length:horizon},(_,ahead)=>
      clamp(wetness+delta*ahead,0,1)
    );
    const currentCost=projectedWetness.reduce((sum,w)=>
      sum+tyreWeatherPenaltyForWetness(currentCategory,w),0
    );
    const candidates=["dry","intermediate","wet"]
      .filter(category=>category!==currentCategory)
      .map(category=>({
        category,tyre:bestAvailableTyre(car,category),
        penalty:projectedWetness.reduce((sum,w)=>
          sum+tyreWeatherPenaltyForWetness(category,w),0
        ),
      }))
      .filter(candidate=>candidate.tyre)
      .sort((a,b)=>a.penalty-b.penalty||a.category.localeCompare(b.category));
    const best=candidates[0];
    if(best){
      const gain=currentCost-best.penalty;
      const immediateGain=tyreWeatherPenaltyForWetness(currentCategory,wetness)
        -tyreWeatherPenaltyForWetness(best.category,wetness);
      const pitLoss=expectedPitLossSeconds(state,car);
      // A substantial immediate deficit can justify a safety-driven stop.
      // Otherwise, demand a positive net pace benefit over the pit cost.
      if(gain>pitLoss+3||(immediateGain>=5&&gain>0)){
        return {
          from_lap:reachable,to_lap:Math.min(limit,reachable+1),
          recommended_lap:reachable,reason:"weather",target_category:best.category,
        };
      }
    }
  }

  // A fresh set must not be replaced by a second scheduled/degradation stop
  // one or two laps later. The wet-weather decision above remains free to
  // override this cooldown when the surface changes genuinely.
  const previousStops=Array.isArray(car?.pitState?.history)?car.pitState.history:[];
  const lastPitLap=previousStops.reduce((max,row)=>Math.max(max,finite(row?.lap,-Infinity)),-Infinity);
  if(currentLap-lastPitLap<=2)return null;

  const strategy=car?.resources?.strategy||{};
  const configured=finite(strategy?.plannedStopLap,null);
  if(text(strategy?.pitPlan)!=="adaptive"&&configured!=null){
    const lap=clamp(Math.round(configured),reachable,limit);
    return {
      from_lap:lap,
      to_lap:lap,
      recommended_lap:lap,
      reason:text(strategy?.pitPlan)==="command"?"player_call":"planned",
      target_category:currentCategory,
    };
  }

  if(currentLap<=1)return null;

  const condition=clamp(finite(car?.tyre?.condition,100),0,100);
  const wearPerLap=Math.max(0,canonicalProjectedTyreWearPerLap(state,car));
  if(wearPerLap<=0.05)return null;

  const projectedFinishCondition=condition-wearPerLap*remaining;
  // 45% is the shared transition into the materially worn tyre band. Plan
  // around ~50% so the stop happens before the steepest pace/risk penalty.
  if(projectedFinishCondition>45)return null;

  const lapsToTarget=Math.max(0,(condition-50)/wearPerLap);
  const center=clamp(currentLap+Math.max(0,Math.floor(lapsToTarget)),reachable,Math.max(reachable,limit-2));
  const thermalStress=Math.max(1,finite(car?.tyre?.thermal_stress_multiplier,1));
  const earlyBias=thermalStress>=1.10?1:0;
  const recommended=clamp(center-earlyBias,reachable,Math.max(reachable,limit-2));

  // Worn tyres are replaced by the category that suits the track now (worn
  // intermediates on a dried track come off for slicks, not new intermediates).
  const suited=wetness==null
    ?currentCategory
    :(["dry","intermediate","wet"]
      .filter((category)=>category===currentCategory||bestAvailableTyre(car,category))
      .sort((a,b)=>tyreWeatherPenaltyForWetness(a,wetness)-tyreWeatherPenaltyForWetness(b,wetness))[0]
      ??currentCategory);
  return {
    from_lap:Math.max(reachable,recommended-1),
    to_lap:Math.min(Math.max(reachable,limit-2),recommended+1),
    recommended_lap:recommended,
    reason:"degradation",
    target_category:suited,
  };
}

function lapPaceSpeedMs(state,car,referenceSpeedMs){
  const length=Math.max(1,finite(state?.track?.lengthM,1));
  const lastLapMs=finite(car?.lastLapMs,null);
  if(lastLapMs!=null&&lastLapMs>1000){
    return clamp(length/(lastLapMs/1000),25,100);
  }
  const target=finite(car?.targetSpeedKmh,null);
  if(target!=null&&target>0)return clamp(target/3.6,25,100);
  return clamp(referenceSpeedMs,25,100);
}

function tyreFadeCostSeconds(state,car,window){
  const remaining=remainingLapsFor(state,car);
  if(remaining<=0)return 0;
  const condition=clamp(finite(car?.tyre?.condition,100),0,100);
  const wear=Math.max(0,canonicalProjectedTyreWearPerLap(state,car));
  const currentPenalty=Math.max(0,finite(tyreConditionEffects(condition)?.pace_penalty_s,0));

  const lapsOnCurrent=window
    ?Math.max(0,Math.min(remaining,window.recommended_lap-currentLapFor(car)))
    :remaining;
  const endCondition=clamp(condition-wear*lapsOnCurrent,0,100);
  const endPenalty=Math.max(0,finite(tyreConditionEffects(endCondition)?.pace_penalty_s,0));
  return round(((currentPenalty+endPenalty)/2)*lapsOnCurrent,3);
}

function rejoinSnapshot(stateLike,car,pitLossS,referenceSpeedMs){
  const active=(stateLike?.cars||[]).filter((row)=>
    row&&!row?.dnf&&row?.status!=="dnf"&&row?.status!=="finished"&&
    String(row?.carId??"")!==String(car?.carId??"")
  );
  const currentAbsolute=Math.max(0,finite(car?.absoluteDistanceM,0));
  const positionForLoss=(lossS)=>{
    const projected=currentAbsolute-Math.max(0,lossS)*referenceSpeedMs;
    return 1+active.filter((row)=>finite(row?.absoluteDistanceM,0)>projected+1e-6).length;
  };
  const uncertaintyS=Math.max(1.5,Math.min(4,pitLossS*0.12));
  const nominalPosition=positionForLoss(pitLossS);
  const bestPosition=positionForLoss(Math.max(0,pitLossS-uncertaintyS));
  const worstPosition=positionForLoss(pitLossS+uncertaintyS);
  const projectedAbsolute=currentAbsolute-pitLossS*referenceSpeedMs;
  const trafficRadiusM=referenceSpeedMs*3.5;
  const trafficCount=active.filter((row)=>
    Math.abs(finite(row?.absoluteDistanceM,0)-projectedAbsolute)<=trafficRadiusM
  ).length;
  return {
    position:nominalPosition,
    best:Math.min(bestPosition,worstPosition),
    worst:Math.max(bestPosition,worstPosition),
    trafficCount,
  };
}

function confidencePct(state,car,window){
  const limit=lapLimitFor(state);
  const completed=Math.max(0,finite(car?.completedLaps,0));
  const elapsedRatio=clamp(completed/Math.max(1,limit),0,1);
  const wearKnown=finite(car?.tyre?.wear_per_lap_pct,0)>0.05;
  const lapKnown=finite(car?.lastLapMs,null)!=null;
  const wetness=clamp(finite(state?.trackState?.wetness,state?.weatherState?.track_wetness??0),0,1);
  const rain=clamp(finite(state?.trackState?.rainIntensity,state?.weatherState?.rain_intensity??0),0,1);
  const weatherPenalty=(wetness>0.05&&wetness<0.75?8:0)+(rain>0.03?5:0);
  const windowBonus=window?4:0;
  return Math.round(clamp(
    48+elapsedRatio*24+(wearKnown?10:0)+(lapKnown?8:0)+windowBonus-weatherPenalty,
    35,
    92
  ));
}

export function buildCanonicalStrategyForecasts(state,cars=state?.cars||[]){
  const stateLike={...state,cars};
  const classification=buildRaceClassification(stateLike);
  const positionByCar=new Map(classification.map((row)=>[String(row?.carId??""),row?.position]));
  // Cars directly ahead and behind on the road, with the timing gap (same lap only).
  const neighbours=new Map(classification.map((row,index)=>{
    const ahead=index>0?classification[index-1]:null;
    const behind=classification[index+1]??null;
    return [String(row?.carId??""),{
      aheadCarId:ahead?.carId??null,
      gapAheadMs:ahead?finite(row?.intervalMs,null):null,
      behindCarId:behind?.carId??null,
      gapBehindMs:behind?finite(behind?.intervalMs,null):null,
    }];
  }));
  const referenceSpeedMs=Math.max(25,finite(canonicalTimingReferenceSpeedMs(stateLike),55));
  const length=Math.max(1,finite(state?.track?.lengthM,1));
  const finishDistance=length*lapLimitFor(state);
  const provisional=[];

  for(const car of cars||[]){
    if(!car||car?.dnf||["dnf","finished"].includes(text(car?.status))){
      provisional.push({
        carId:String(car?.carId??""),
        forecast:null,
        projectedTimeS:Infinity,
        uncertaintyS:Infinity,
      });
      continue;
    }

    const strategy=car?.resources?.strategy||{};
    const baseWindow=pitWindowFor(stateLike,car);
    const targetCategory=baseWindow?.target_category??text(car?.tyre?.category||"dry");
    const requestedTyre=(car?.resources?.availableTyres||[]).find(row=>
      String(row?.tyre_id??"")===String(strategy?.nextTyreId??"")&&
      text(row?.category||"dry")===targetCategory
    )??null;
    // Honour the configured specification at ordinary planned stops when
    // it remains suitable. A stale dry request must not override a wet tyre
    // during a weather/degradation stop; refitting the same specification
    // is allowed because its ID denotes a compound, not a physical set.
    const nextTyre=baseWindow
      ?baseWindow.reason==="weather"
        ?bestAvailableTyre(car,targetCategory)
        :requestedTyre??bestAvailableTyre(car,targetCategory,{allowSameId:true})
      :null;
    const position=positionByCar.get(String(car?.carId??""))??null;
    const repairDecision=repairDecisionFor(stateLike,car,{
      window:baseWindow,
      nextTyre,
      position,
      fieldSize:classification.length,
    });
    const repairPlanned=Boolean(
      strategy?.aiControlled!==false&&repairDecision?.should_repair
    );
    const repairOnly=Boolean(
      repairPlanned&&!baseWindow&&repairDecision?.dedicated_stop
    );
    const repairLap=repairOnly?nextReachablePitLap(stateLike,car):null;
    const window=baseWindow??(repairLap==null?null:{
      from_lap:repairLap,
      to_lap:repairLap,
      recommended_lap:repairLap,
      reason:"damage_repair",
      target_category:text(car?.tyre?.category||"dry"),
    });
    const nextTyreId=baseWindow
      ?nextTyre?.tyre_id??strategy?.nextTyreId??null
      :null;
    const tyreChangeRequested=Boolean(baseWindow&&nextTyreId);
    const basePitLossS=expectedPitLossSeconds(
      stateLike,
      car,
      {tyreChange:tyreChangeRequested}
    );
    const repairServiceS=repairPlanned
      ?Math.max(0,finite(repairDecision?.incremental_service_s,0))
      :0;
    const pitLossS=round(basePitLossS+repairServiceS,3);
    const rejoin=rejoinSnapshot(stateLike,car,pitLossS,referenceSpeedMs);
    const confidence=confidencePct(stateLike,car,window);
    const remainingDistance=Math.max(0,finishDistance-finite(car?.absoluteDistanceM,0));
    const paceSpeed=lapPaceSpeedMs(stateLike,car,referenceSpeedMs);
    const fadeCostS=tyreFadeCostSeconds(stateLike,car,window);
    const stopCostS=window?pitLossS:0;
    const repairBenefitS=repairPlanned
      ?Math.max(0,finite(repairDecision?.projected_stay_out_loss_s,0))
      :0;
    const projectedTimeS=Math.max(
      0,
      remainingDistance/paceSpeed+fadeCostS+stopCostS-repairBenefitS
    );
    const uncertaintyS=Math.max(2,(100-confidence)*0.18+remainingLapsFor(stateLike,car)*0.08);
    const wearPerLap=Math.max(0,canonicalProjectedTyreWearPerLap(stateLike,car));
    const projectedFinishCondition=clamp(
      finite(car?.tyre?.condition,100)-wearPerLap*remainingLapsFor(stateLike,car),
      0,
      100
    );

    provisional.push({
      carId:String(car?.carId??""),
      projectedTimeS,
      uncertaintyS,
      forecast:{
        model:"rw11d",
        current_position:position,
        ahead_car_id:neighbours.get(String(car?.carId??""))?.aheadCarId??null,
        gap_ahead_ms:neighbours.get(String(car?.carId??""))?.gapAheadMs??null,
        behind_car_id:neighbours.get(String(car?.carId??""))?.behindCarId??null,
        gap_behind_ms:neighbours.get(String(car?.carId??""))?.gapBehindMs??null,
        pit_window:window?{
          from_lap:window.from_lap,
          to_lap:window.to_lap,
          recommended_lap:window.recommended_lap,
        }:null,
        pit_reason:window?.reason??null,
        next_tyre_id:nextTyreId,
        tyre_change_requested:tyreChangeRequested,
        expected_pit_loss_s:window?pitLossS:null,
        pit_rejoin_position:window?rejoin.position:null,
        pit_rejoin_best:window?rejoin.best:null,
        pit_rejoin_worst:window?rejoin.worst:null,
        pit_rejoin_traffic_count:window?rejoin.trafficCount:null,
        damage_repair:repairDecision?{
          model:repairDecision.model??null,
          should_repair:Boolean(repairDecision.should_repair),
          repair_components:Array.isArray(repairDecision.repair_components)
            ?[...repairDecision.repair_components]
            :[],
          dedicated_stop:Boolean(repairDecision.dedicated_stop),
          reason:repairDecision.reason??null,
          recovered_pace_s_per_lap:finite(repairDecision.recovered_pace_s_per_lap,0),
          projected_stay_out_loss_s:finite(repairDecision.projected_stay_out_loss_s,0),
          incremental_service_s:finite(repairDecision.incremental_service_s,0),
          effective_pit_cost_s:finite(repairDecision.effective_pit_cost_s,0),
          safety_value_s:finite(repairDecision.safety_value_s,0),
          decision_margin_s:finite(repairDecision.decision_margin_s,0),
        }:null,
        projected_finish_position:null,
        projected_finish_best:null,
        projected_finish_worst:null,
        projection_confidence_pct:confidence,
        projected_finish_tyre_condition:round(projectedFinishCondition,2),
        projected_wear_per_lap_pct:round(wearPerLap,3),
      },
    });
  }

  const active=provisional.filter((row)=>Number.isFinite(row.projectedTimeS));
  const nominal=[...active].sort((a,b)=>
    a.projectedTimeS-b.projectedTimeS||a.carId.localeCompare(b.carId)
  );
  const nominalPosition=new Map(nominal.map((row,index)=>[row.carId,index+1]));

  return new Map(provisional.map((row)=>{
    if(!row.forecast)return [row.carId,null];
    const own=row.projectedTimeS;
    const bestTime=own-row.uncertaintyS;
    const worstTime=own+row.uncertaintyS;
    const best=1+active.filter((other)=>other.carId!==row.carId&&other.projectedTimeS<bestTime).length;
    const worst=1+active.filter((other)=>other.carId!==row.carId&&other.projectedTimeS<worstTime).length;
    return [row.carId,{
      ...row.forecast,
      projected_finish_position:nominalPosition.get(row.carId)??null,
      projected_finish_best:Math.min(best,worst),
      projected_finish_worst:Math.max(best,worst),
    }];
  }));
}


// AI pit tactics from the real gaps on the road (green flag only):
// - undercut: the car ahead is within what a fresh set gains on the in and
//   out laps, it has not stopped either and is due too, and our own stop is
//   one to three laps away: stop now;
// - cover: the car that was just behind has stopped and would come out
//   within reach on fresh tyres: stop now to keep the place;
// - traffic: stopping now drops the car into a group: stay out one lap more
//   while the tyres still hold.
// The undercut is worth more in the eras the season rules say so.
const undercutCache=new Map();
function undercutStrength(state){
  const year=finite(state?.track?.year,1980);
  if(!undercutCache.has(year))undercutCache.set(year,finite(seasonRaceRules(null,year)?.undercut_strength,0.7));
  return undercutCache.get(year);
}
function stopsOf(car){
  return Array.isArray(car?.pitState?.history)?car.pitState.history.length:0;
}
function lastStop(car){
  const history=Array.isArray(car?.pitState?.history)?car.pitState.history:[];
  return history[history.length-1]??null;
}

export function aiPitTactic(state,car,forecast,{carsById=new Map(),forecasts=new Map(),referenceSpeedMs=55}={}){
  const strategy=car?.resources?.strategy||{};
  if(strategy?.aiControlled===false||!forecast?.pit_window)return null;
  if(!["planned","degradation"].includes(text(forecast?.pit_reason)))return null;
  const control=text(state?.raceControlState?.mode||"green");
  if(control&&control!=="green")return null;
  const reachable=nextReachablePitLap(state,car);
  if(reachable==null||remainingLapsFor(state,car)<8)return null;
  const strength=undercutStrength(state);
  if(strength<0.3)return null;
  const stops=stopsOf(car);
  const memo=strategy?.pitTactic;
  if(memo&&finite(memo.stops,-1)===stops&&finite(memo.lap,0)>=reachable)return memo;

  const recommended=finite(forecast.pit_window.recommended_lap,reachable);
  const lapsEarly=recommended-reachable;
  const condition=clamp(finite(car?.tyre?.condition,100),0,100);
  const wornPenalty=Math.max(0,finite(tyreConditionEffects(condition)?.pace_penalty_s,0));
  const freshGainS=strength*(0.8+2*wornPenalty);
  const driver=car?.performance?.driver||{};
  const aggression=clamp(finite(driver.aggression,50),0,100);
  const intelligence=clamp(finite(driver.raceIntelligence,60),0,100);
  const currentLap=currentLapFor(car);
  const make=(lap,reason,target=null)=>({lap,reason,target,stops,decidedLap:currentLap});

  // Cover: a rival that was within reach behind has just stopped.
  if(lapsEarly<=5){
    const reachM=(freshGainS+1.5)*referenceSpeedMs;
    const own=finite(car?.absoluteDistanceM,0);
    for(const other of carsById.values()){
      if(other?.carId===car?.carId||other?.dnf||stopsOf(other)<=stops)continue;
      const stop=lastStop(other);
      if(finite(stop?.lap,-9)<currentLap-1)continue;
      const virtualM=finite(other?.absoluteDistanceM,0)+finite(stop?.lossMs,0)/1000*referenceSpeedMs;
      if(virtualM<own&&own-virtualM<=reachM)return make(reachable,"cover",other.carId);
    }
  }

  // Undercut on the car directly ahead.
  const ahead=carsById.get(String(forecast?.ahead_car_id??""));
  const gapAheadS=finite(forecast?.gap_ahead_ms,null);
  if(ahead&&gapAheadS!=null&&lapsEarly>=1&&lapsEarly<=3&&stopsOf(ahead)===stops&&!ahead?.pitState?.active){
    const attackS=freshGainS*(0.85+(aggression-50)/250+(intelligence-60)/400);
    const aheadDue=Boolean(forecasts.get(String(ahead.carId))?.pit_window);
    const clearRejoin=finite(forecast?.pit_rejoin_traffic_count,0)<=1;
    if(aheadDue&&clearRejoin&&gapAheadS/1000<attackS)return make(reachable,"undercut",ahead.carId);
  }

  // Traffic: one more lap rather than a rejoin into a group.
  if(lapsEarly<=0&&finite(forecast?.pit_rejoin_traffic_count,0)>=3&&condition>40&&remainingLapsFor(state,car)>10){
    return make(Math.min(lapLimitFor(state)-2,reachable+1),"traffic");
  }
  return null;
}

function planCar(state,car,forecast,tactic=null){
  if(!car)return car;
  const strategy=car?.resources?.strategy||{};
  const base={
    ...car,
    resources:{
      ...(car?.resources||{}),
      strategy:{
        ...strategy,
        forecast:forecast?{...forecast}:null,
      },
    },
  };

  if(car?.dnf||["dnf","finished"].includes(text(car?.status))||car?.pitState?.active)return base;

  const pitPlan=text(strategy?.pitPlan);
  const adaptive=pitPlan==="adaptive";
  const aiControlled=strategy?.aiControlled!==false;
  const window=forecast?.pit_window??null;
  const automaticWindow=Boolean(aiControlled&&window);
  const automaticRepair=Boolean(
    aiControlled&&
    forecast?.damage_repair?.should_repair&&
    Array.isArray(forecast?.damage_repair?.repair_components)&&
    forecast.damage_repair.repair_components.length
  );

  // A player pit command is authoritative. The shared strategy engine may
  // expose advice, but must never silently rewrite an explicit player call.
  if(pitPlan==="command")return base;

  // AI plans are starting intentions, not hard locks. Once the canonical
  // forecast identifies a real weather/degradation window, AI cars must be
  // allowed to react even if they began the race as no_stop / one_stop /
  // completed. Player non-adaptive plans remain untouched.
  if(!adaptive&&!automaticWindow&&!automaticRepair)return base;

  if(!window){
    const requestedRepairs=Array.isArray(strategy?.repairComponentsRequested)
      ?strategy.repairComponentsRequested
      :[];
    const hasAutomaticPlan=Boolean(strategy?.autoPitReason)||requestedRepairs.length>0;
    if(!hasAutomaticPlan)return base;
    if(!adaptive&&!aiControlled)return base;
    return {
      ...base,
      resources:{
        ...base.resources,
        strategy:{
          ...base.resources.strategy,
          plannedStopLap:null,
          autoPitReason:null,
          repairComponentsRequested:[],
        },
      },
    };
  }

  const reachable=nextReachablePitLap(state,car);
  if(reachable==null)return base;
  const recommended=clamp(
    Math.round(finite(tactic?.lap,finite(window?.recommended_lap,reachable))),
    reachable,
    lapLimitFor(state)
  );
  const tyreChangeRequested=forecast?.tyre_change_requested===undefined
    ?Boolean(forecast?.next_tyre_id??strategy?.nextTyreId)
    :Boolean(forecast.tyre_change_requested);
  const nextTyreId=tyreChangeRequested
    ?forecast?.next_tyre_id??strategy?.nextTyreId??null
    :strategy?.nextTyreId??null;
  const repairComponents=automaticRepair
    ?forecast.damage_repair.repair_components.map(String).filter(Boolean)
    :[];

  return {
    ...base,
    resources:{
      ...base.resources,
      strategy:{
        ...base.resources.strategy,
        plannedStopLap:recommended,
        nextTyreId,
        tyreChangeRequested,
        repairComponentsRequested:repairComponents,
        autoPitReason:tactic
          ?tactic.reason
          :adaptive||automaticWindow||forecast?.pit_reason==="damage_repair"
            ?forecast?.pit_reason??"strategy"
            :strategy?.autoPitReason??null,
        pitTactic:tactic??null,
      },
    },
  };
}

export function planCanonicalPitStrategies(state,cars=state?.cars||[]){
  const stateLike={...state,cars};
  const forecasts=buildCanonicalStrategyForecasts(stateLike,cars);
  const carsById=new Map((cars||[]).filter(Boolean).map((car)=>[String(car?.carId??""),car]));
  const referenceSpeedMs=Math.max(25,finite(canonicalTimingReferenceSpeedMs(stateLike),55));
  return (cars||[]).map((car)=>{
    const forecast=forecasts.get(String(car?.carId??""))??null;
    const tactic=aiPitTactic(stateLike,car,forecast,{carsById,forecasts,referenceSpeedMs});
    return planCar(stateLike,car,forecast,tactic);
  });
}
