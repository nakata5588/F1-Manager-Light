// src/race2/core/RaceDynamics.js
// RW8.3B: deterministic pace, speed, braking and corner response for RW2.
//
// This module is pure RaceState logic. It consumes only detached performance
// snapshots and the canonical TrackModel; it never reaches back into GameState.

import {
  trackCornerSeverityAhead,
  trackCornerSeverityAtDistance,
} from "../track/TrackModel.js";
import { raceResourcePerformance } from "./RaceResources.js";
import { raceTeamOrderPaceMultiplier } from "./RaceTeamOrders.js";
import { raceBattlePaceMultiplier } from "./RacePassingSimple.js";
import { raceControlPaceMultiplier } from "./RaceControlLifecycle.js";
import { raceEngineModeOf } from "./RaceDriverModes.js";
import { setupEffects, trackSetupOptimum } from "../../domain/carSetup.js";
import {
  raceDriverFormMultiplier,
  raceLaunchAccelerationMultiplier,
} from "./RaceDriverForm.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
// Decimal rounding without string formatting (toFixed dominated step cost).
const ROUND_SCALE=[1,10,100,1000,1e4,1e5,1e6,1e7,1e8,1e9];
const roundTo=(value,digits)=>{
  const scale=ROUND_SCALE[digits]??10**digits;
  return Math.round(value*scale)/scale;
};
const round=(value,digits=3)=>roundTo(finite(value,0),digits);

const ERA_STRAIGHT_SPEED_KMH=Object.freeze([
  [1950,275],
  [1960,290],
  [1970,305],
  [1980,315],
  [1990,325],
  [2000,335],
  [2010,340],
  [2020,345],
  [2030,350],
]);

export function eraStraightSpeedKmh(year){
  const y=finite(year,1980);
  if(y<=ERA_STRAIGHT_SPEED_KMH[0][0])return ERA_STRAIGHT_SPEED_KMH[0][1];
  for(let index=1;index<ERA_STRAIGHT_SPEED_KMH.length;index+=1){
    const [yearB,speedB]=ERA_STRAIGHT_SPEED_KMH[index];
    const [yearA,speedA]=ERA_STRAIGHT_SPEED_KMH[index-1];
    if(y<=yearB){
      const t=(y-yearA)/Math.max(1,yearB-yearA);
      return speedA+(speedB-speedA)*t;
    }
  }
  return ERA_STRAIGHT_SPEED_KMH[ERA_STRAIGHT_SPEED_KMH.length-1][1];
}

function carPerformance(car){
  return car?.performance?.car||{};
}

function driverPerformance(car){
  return car?.performance?.driver||{};
}

function performanceScore(car,key,fallback=70){
  const value=finite(carPerformance(car)?.[key],fallback);
  return clamp(value,0,100);
}

function driverRaceScore(car){
  return clamp(finite(driverPerformance(car)?.raceScore,70),0,100);
}

// Car setup: straight speed, corner speed and traction (see domain/carSetup).
// In the race only part of the gain survives (full fuel, worn tyres) unless
// the team did long runs in practice: race_weight comes from practice.
export function raceCarSetupEffects(state,car){
  const setup=car?.performance?.car?.setup??null;
  const effects=setupEffects(setup?.values??null,trackSetupOptimum(state?.track),state?.track?.year??state?.year,
    {quality:setup?.quality_factor??null});
  const weight=String(state?.session?.type||"race")==="race"
    ?clamp(finite(setup?.race_weight,1),0,1)
    :1;
  if(weight===1)return effects;
  const scaled=(value)=>1+(value-1)*weight;
  return {
    ...effects,
    straightMultiplier:scaled(effects.straightMultiplier),
    cornerMultiplier:scaled(effects.cornerMultiplier),
    accelerationMultiplier:scaled(effects.accelerationMultiplier),
  };
}

function damagePaceMultiplier(state,car,rawTargetSpeedKmh){
  const paceLossS=Math.max(0,finite(car?.damage?.pace_loss_s_per_lap,0));
  if(paceLossS<=0)return 1;
  const lengthM=Math.max(1,finite(state?.track?.lengthM,5000));
  const localTargetMs=Math.max(25,finite(rawTargetSpeedKmh,200)/3.6);
  const estimatedAverageMs=Math.max(20,localTargetMs*0.62);
  const estimatedLapS=Math.max(20,lengthM/estimatedAverageMs);
  return clamp(estimatedLapS/(estimatedLapS+paceLossS),0.88,1);
}

export function raceTargetSpeedProfile(state,car){
  const speedMs=Math.max(0,finite(car?.speedMs,finite(car?.speedKmh,0)/3.6));
  const distance=finite(car?.distanceAlongLapM,0);
  const currentSeverity=trackCornerSeverityAtDistance(state?.track,distance);
  const kinematicBraking=state?.track?.speedProfile?.brakingModel==="distance_sensitive";
  const lookaheadM=kinematicBraking
    ?clamp(85+speedMs*4.1,85,450)
    :clamp(45+speedMs*1.55,45,185);
  const aheadSeverity=kinematicBraking?null:trackCornerSeverityAhead(
    state?.track,
    distance,
    lookaheadM,
    {samples:6}
  );

  const power=performanceScore(car,"power",70);
  const race=performanceScore(car,"race",70);
  const chassis=performanceScore(car,"chassis",70);
  const driver=driverRaceScore(car);

  const straightScore=power*0.30+race*0.55+driver*0.15;
  const straightFactor=clamp(0.90+straightScore*0.00135,0.90,1.04);
  // Era and actual car/driver performance set the free straight speed.
  // Corner severity and braking distance — not a track-specific magic cap —
  // determine how much of it is physically reachable on a given circuit.
  // Engine mode moves top speed only (straights), not cornering.
  const setup=raceCarSetupEffects(state,car);
  const straightTarget=eraStraightSpeedKmh(state?.track?.year)*straightFactor*
    raceEngineModeOf(car).straightMultiplier*setup.straightMultiplier;

  const handlingScore=chassis*0.55+race*0.20+driver*0.25;
  // Hairpin circuits may require lower retained corner speed than the former
  // 0.70 factor floor allowed. Existing profiles at >=0.70 are unchanged.
  const cornerRetentionFactor=clamp(
    finite(state?.track?.speedProfile?.cornerRetentionFactor,1),0.35,1.1
  );
  const cornerRetention=clamp(0.28+handlingScore*0.0015,0.31,0.44)*
    cornerRetentionFactor;
  // The legacy model applies the entire upcoming corner speed across the
  // full lookahead distance. With an actual 16-corner circuit this causes
  // prolonged unnatural low-speed zones. On profiles explicitly opting in,
  // instead derive the safe *current* speed from the physical braking distance:
  // v_now^2 <= v_corner^2 + 2*a*distance. No speed or position teleports.
  // Other tracks retain their historical behaviour until individually audited.
  let effectiveSeverity=clamp(Math.max(currentSeverity,(aheadSeverity??0)*0.96),0,1);
  if(kinematicBraking){
    const plannedDecelMs2=7.7;
    const brakingMarginM=12;
    const probes=12;
    let maxSafeNowKmh=straightTarget;
    for(let i=1;i<=probes;i+=1){
      const distanceAhead=lookaheadM*i/probes;
      const severity=trackCornerSeverityAtDistance(state?.track,distance+distanceAhead);
      const safeCornerKmh=straightTarget*(1-severity*(1-cornerRetention));
      const safeNowKmh=3.6*Math.sqrt(
        (safeCornerKmh/3.6)**2+
        2*plannedDecelMs2*Math.max(0,distanceAhead-brakingMarginM)
      );
      maxSafeNowKmh=Math.min(maxSafeNowKmh,safeNowKmh);
    }
    const immediateCornerKmh=straightTarget*
      (1-currentSeverity*(1-cornerRetention));
    const constrainedKmh=Math.min(immediateCornerKmh,maxSafeNowKmh);
    effectiveSeverity=clamp(
      (1-constrainedKmh/Math.max(1,straightTarget))/
        Math.max(0.01,1-cornerRetention),0,1
    );
  }
  const resourcePerformance=raceResourcePerformance(car,state);
  const rawTargetSpeedKmh=Math.max(
    55,
    straightTarget*(1-effectiveSeverity*(1-cornerRetention))*
      (1+(setup.cornerMultiplier-1)*effectiveSeverity)
  );
  const damageMultiplier=damagePaceMultiplier(state,car,rawTargetSpeedKmh);
  const controlPaceMultiplier=raceControlPaceMultiplier(state?.raceControlState?.mode);
  const teamOrderPaceMultiplier=raceTeamOrderPaceMultiplier(state,car);
  const battlePaceMultiplier=raceBattlePaceMultiplier(state,car);
  // Consistency, mistakes and wet skill. Neutralised under SC/VSC (the
  // control multiplier then sets the pace).
  const driverFormMultiplier=controlPaceMultiplier<1?1:raceDriverFormMultiplier(state,car);
  // Timed sessions only: run phase (out/in lap) and track evolution.
  const sessionPaceMultiplier=clamp(finite(car?.sessionPaceMultiplier,1),0.5,1.05)*
    clamp(finite(state?.session?.trackEvolution?.paceMultiplier,1),0.9,1.02);
  const targetSpeedKmh=Math.max(
    45,
    rawTargetSpeedKmh*
      driverFormMultiplier*
      sessionPaceMultiplier*
      finite(resourcePerformance?.paceMultiplier,1)*
      damageMultiplier*
      controlPaceMultiplier*
      teamOrderPaceMultiplier*
      battlePaceMultiplier
  );

  return {
    targetSpeedKmh:round(targetSpeedKmh,3),
    rawTargetSpeedKmh:round(rawTargetSpeedKmh,3),
    straightTargetKmh:round(straightTarget,3),
    resourcePaceMultiplier:round(resourcePerformance?.paceMultiplier,6),
    damagePaceMultiplier:round(damageMultiplier,6),
    raceControlPaceMultiplier:round(controlPaceMultiplier,6),
    teamOrderPaceMultiplier:round(teamOrderPaceMultiplier,6),
    battlePaceMultiplier:round(battlePaceMultiplier,6),
    driverFormMultiplier:round(driverFormMultiplier,6),
    cornerSeverity:round(currentSeverity,4),
    effectiveCornerSeverity:round(effectiveSeverity,4),
    lookaheadM:round(lookaheadM,3),
  };
}

export function raceAccelerationForTarget(state,car,targetSpeedKmh){
  const stepMs=clamp(state?.session?.simulation?.stepMs,10,1000);
  const dt=stepMs/1000;
  const currentMs=Math.max(0,finite(car?.speedMs,finite(car?.speedKmh,0)/3.6));
  const targetMs=Math.max(0,finite(targetSpeedKmh,0)/3.6);
  const delta=targetMs-currentMs;

  const power=performanceScore(car,"power",70);
  const chassis=performanceScore(car,"chassis",70);
  const driver=driverRaceScore(car);

  if(delta<-0.05){
    const brakingCapability=7.4+chassis*0.026+driver*0.010;
    const needed=Math.abs(delta)/Math.max(1e-9,dt);
    return -round(Math.min(brakingCapability,needed),4);
  }

  if(delta>0.05){
    const resourcePerformance=raceResourcePerformance(car,state);
    // Traction out of corners needs the chassis as well as the engine.
    const baseAcceleration=(3.2+power*0.02+chassis*0.015)*
      raceCarSetupEffects(state,car).accelerationMultiplier*
      finite(resourcePerformance?.accelerationMultiplier,1)*
      raceLaunchAccelerationMultiplier(state,car);
    if(baseAcceleration<=0)return 0;
    const remainingRatio=targetMs>0?clamp(delta/targetMs,0,1):0;
    const taper=clamp(remainingRatio*2.4,0.16,1);
    const capability=baseAcceleration*taper;
    const needed=delta/Math.max(1e-9,dt);
    return round(Math.min(capability,needed),4);
  }

  return 0;
}

export function raceDynamicsForCar(state,car){
  if(!car?.performance?.car&&!car?.performance?.driver)return null;
  const profile=raceTargetSpeedProfile(state,car);
  return {
    ...profile,
    accelerationMs2:raceAccelerationForTarget(state,car,profile.targetSpeedKmh),
  };
}
