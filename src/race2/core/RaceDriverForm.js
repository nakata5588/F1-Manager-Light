// src/race2/core/RaceDriverForm.js
// Driver attributes that act on the car lap by lap, on top of the base pace
// score: consistency, small mistakes (with pressure), wet skill and the start.
//
// Every effect is a pure function of the race seed, the car and its position
// in the race (lap, distance, time). No extra state is stored on the car, so
// live and fast simulation stay identical and old saves keep working.

import { hashSeed } from "../../core/random.js";
import { RACE_PACE_MODES } from "../../domain/raceTyreModel.js";
import { raceTrackWetness } from "./RaceResources.js";
import { raceOnStandingStart } from "./RaceTraffic.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
// FNV alone barely moves the high bits when only a trailing lap number
// changes, so mix it (murmur3 finaliser) before turning it into [0,1).
function unit(state,key){
  let h=hashSeed(`${state?.seed||"rw2"}::driver-form::${key}`);
  h^=h>>>16;h=Math.imul(h,0x85ebca6b);
  h^=h>>>13;h=Math.imul(h,0xc2b2ae35);
  h^=h>>>16;
  return (h>>>0)/4294967296;
}
const attr=(car,key,fallback)=>clamp(finite(car?.performance?.driver?.[key],fallback),0,100);

// Mistake window: a lock-up or a run wide over a short stretch of track.
export const RACE_MISTAKE_WINDOW_M=140;
const MISTAKE_SPEED_FACTOR=0.72;
// The launch window ends once the car has covered this distance from its grid slot.
export const RACE_LAUNCH_DISTANCE_M=450;

/** Per-lap pace loss from consistency: always >= 0, larger and more variable for low consistency. */
export function raceConsistencyLoss(state,car){
  const consistency=attr(car,"consistency",65);
  const lap=Math.max(1,Math.floor(finite(car?.lap,1)));
  const amplitude=0.002+(100-consistency)*0.00014;
  const u=unit(state,`consistency:${car?.carId}:${lap}`);
  return amplitude*u*u;
}

/**
 * Risk from how hard the car is driven: the pace mode (Attack 1.14, Save 0.88)
 * times the tyre's wear risk (1 on healthy tyres, up to 2 on finished ones).
 */
export function raceDrivingRiskMultiplier(car){
  const pace=RACE_PACE_MODES[String(car?.resources?.paceMode||"balanced")]||RACE_PACE_MODES.balanced;
  const tyreRisk=clamp(finite(car?.tyre?.risk_multiplier,1),1,2.5);
  return clamp(finite(pace?.risk_mult,1)*tyreRisk,0.5,3);
}

/** Probability that this lap contains a mistake. */
export function raceMistakeProbability(state,car){
  const propensity=attr(car,"mistakePropensity",25);
  const pressureHandling=attr(car,"pressureHandling",65);
  const wetSkill=attr(car,"wetSkill",65);
  const wetness=raceTrackWetness(state);
  const base=0.002+propensity*0.0006;
  const battle=String(car?.battle?.phase||"none");
  const underPressure=battle==="approach"||battle==="side_by_side";
  const pressure=underPressure?1+(100-pressureHandling)/40:1;
  const wet=1+wetness*(100-wetSkill)/35;
  return clamp(base*pressure*wet*raceDrivingRiskMultiplier(car),0,0.35);
}

export function raceMistakeActive(state,car){
  const lengthM=Math.max(1,finite(state?.track?.lengthM,5000));
  const lap=Math.max(1,Math.floor(finite(car?.lap,1)));
  // No mistakes on the opening run to the first corner: the launch model owns it.
  if(lap<=1&&finite(car?.absoluteDistanceM,0)-finite(car?.gridStartOffsetM,0)<RACE_LAUNCH_DISTANCE_M*2)return false;
  const startM=unit(state,`mistake-at:${car?.carId}:${lap}`)*Math.max(0,lengthM-RACE_MISTAKE_WINDOW_M);
  const along=finite(car?.distanceAlongLapM,0);
  if(along<startM||along>startM+RACE_MISTAKE_WINDOW_M)return false;
  return unit(state,`mistake:${car?.carId}:${lap}`)<raceMistakeProbability(state,car);
}

/** Wet skill: relative pace change on a wet track (0 when dry). */
export function raceWetSkillGain(state,car){
  const wetness=raceTrackWetness(state);
  if(wetness<=0)return 0;
  return wetness*(attr(car,"wetSkill",65)-65)*0.0005;
}

/** Combined pace multiplier applied to the free target speed. */
export function raceDriverFormMultiplier(state,car){
  if(!car?.performance?.driver)return 1;
  let multiplier=(1-raceConsistencyLoss(state,car))*(1+raceWetSkillGain(state,car));
  if(raceMistakeActive(state,car))multiplier*=MISTAKE_SPEED_FACTOR;
  return clamp(multiplier,0.6,1.05);
}

function launchTravelM(car){
  return Math.max(0,finite(car?.absoluteDistanceM,0)-finite(car?.gridStartOffsetM,0));
}

/** True while the car is still on its standing start. */
export function raceInLaunchPhase(state,car){
  if(!car?.performance?.driver)return false;
  return raceOnStandingStart(state,car,RACE_LAUNCH_DISTANCE_M);
}

/**
 * Chance of moving before the lights go out: about one car in 250, a little
 * higher for aggressive or error-prone drivers.
 */
export function raceJumpStartProbability(car){
  const aggression=attr(car,"aggression",60);
  const mistakes=attr(car,"mistakePropensity",25);
  return clamp(0.002+Math.max(0,aggression-55)*0.00008+Math.max(0,mistakes-25)*0.00006,0.001,0.012);
}

/** True when this car jumps the start (fixed by the race seed). */
export function raceJumpStart(state,car){
  if(!car?.performance?.driver)return false;
  return unit(state,`jump-start:${car?.carId}`)<raceJumpStartProbability(car);
}

/** Reaction time at the lights, with a rare bogged start. */
export function raceLaunchReactionMs(state,car){
  const launch=attr(car,"startLaunch",65);
  const jitter=unit(state,`launch-reaction:${car?.carId}`);
  // A jumped start leaves before the lights go out.
  if(raceJumpStart(state,car))return jitter*40;
  const bogChance=0.015+(100-launch)*0.0006;
  const bogged=unit(state,`launch-bog:${car?.carId}`)<bogChance;
  return 150+(100-launch)*5+jitter*200+(bogged?800+jitter*700:0);
}

/** Acceleration multiplier during the launch (1 outside it). */
export function raceLaunchAccelerationMultiplier(state,car){
  if(!raceInLaunchPhase(state,car))return 1;
  // Reaction only holds a car that has not left its grid slot yet.
  if(launchTravelM(car)<0.5&&finite(state?.simulationTimeMs,0)<raceLaunchReactionMs(state,car))return 0;
  const launch=attr(car,"startLaunch",65);
  const variation=(unit(state,`launch-grip:${car?.carId}`)-0.5)*0.06;
  return clamp(1+(launch-65)*0.006+variation,0.75,1.25);
}
