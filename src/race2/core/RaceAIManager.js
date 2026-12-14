// src/race2/core/RaceAIManager.js
// AI race management: once per lap, every AI-controlled car reviews its pace,
// engine mode and wheel-to-wheel mode, the same three orders the player gives
// from the pit wall. Decisions are rule-based and deterministic (no RNG):
//
// - fuel margin against the laps left decides whether the car must save;
// - worn tyres far from the planned stop mean conserving;
// - a car close ahead (or a short run to the flag) means attacking;
// - a close fight late in the race earns the engine push, unless the car is
//   fragile or short of fuel;
// - wheel-to-wheel follows the gaps: attack the car ahead, defend from behind.
//
// The driver's character shifts the thresholds: aggressive drivers attack
// from further back, intelligent drivers keep a tighter fuel margin.

import { RACE_ENGINE_MODES } from "./RaceDriverModes.js";
import { hashSeed } from "../../core/random.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
const text=(value)=>String(value??"");

const NEUTRAL_CONTROL=new Set(["SAFETY_CAR","VSC","RED_FLAG"]);

function lapsLeftFor(state,car){
  const limit=finite(state?.session?.lapLimit,finite(state?.track?.laps,0));
  return Math.max(0,limit-finite(car?.completedLaps,0));
}

function fuelMargin(state,car,lapsLeft){
  if(lapsLeft<=0)return 9;
  const lengthKm=Math.max(0.5,finite(state?.track?.lengthM,5000)/1000);
  const burn=Math.max(0.01,finite(car?.resources?.fuelBurnKgPerKm,0.6));
  const engine=RACE_ENGINE_MODES[text(car?.resources?.engineMode)||"normal"]||RACE_ENGINE_MODES.normal;
  const needed=burn*lengthKm*lapsLeft*engine.fuelMultiplier;
  return finite(car?.fuelKg,0)/Math.max(0.1,needed);
}

/**
 * Decide the orders for one AI car. `gapAheadMs` / `gapBehindMs` are the
 * timing gaps to the cars directly ahead and behind (null when none).
 */
export function raceAIDecision({car,lapsLeft,margin,gapAheadMs,gapBehindMs,control="GREEN"}){
  if(NEUTRAL_CONTROL.has(text(control).toUpperCase())){
    return {paceMode:"balanced",engineMode:"normal",battleMode:"normal",reason:"neutralised"};
  }
  const driver=car?.performance?.driver||{};
  const aggression=clamp(finite(driver.aggression,60),0,100);
  const intelligence=clamp(finite(driver.raceIntelligence,60),0,100);
  const tyre=clamp(finite(car?.tyre?.condition,100),0,100);
  const plannedStop=finite(car?.resources?.strategy?.plannedStopLap,null);
  const lap=finite(car?.completedLaps,0)+1;
  const lapsToStop=plannedStop==null?Infinity:plannedStop-lap;
  const failure=clamp(finite(car?.reliability?.mechanicalFailureChance,0.15),0,1);
  // Aggressive drivers attack from further back; clever ones run tighter fuel.
  const attackGap=1100+(aggression-50)*14;
  const fuelFloor=1.02-(intelligence-50)*0.0008;
  const ahead=gapAheadMs==null?Infinity:gapAheadMs;
  const behind=gapBehindMs==null?Infinity:gapBehindMs;

  let paceMode="balanced";
  let reason="steady";
  if(margin<fuelFloor-0.03){
    paceMode="conserve";reason="fuel";
  }else if(tyre<30&&lapsToStop>3){
    paceMode="conserve";reason="tyres";
  }else if(ahead<attackGap&&tyre>45&&margin>fuelFloor+0.01){
    paceMode="attack";reason="chasing";
  }else if(lapsLeft<=5&&margin>fuelFloor&&tyre>20){
    paceMode="attack";reason="final_laps";
  }

  let engineMode="normal";
  if(margin<fuelFloor-0.02){
    engineMode="save";
  }else if((ahead<1000||behind<1000)&&lapsLeft<=20&&margin>fuelFloor+0.03&&failure<0.3){
    engineMode="push";
  }

  let battleMode="normal";
  if(ahead<800)battleMode="attack";
  else if(behind<800)battleMode="defend";

  return {paceMode,engineMode,battleMode,reason};
}

/**
 * Apply AI decisions to the cars (once per completed lap per car). Player
 * cars and cars in the pit lane, retired or finished are left alone.
 */
export function applyRaceAIManagement(state,cars){
  if(!Array.isArray(cars)||!cars.length)return cars;
  const rows=Array.isArray(state?.classification)?state.classification:[];
  if(!rows.length)return cars;
  const control=text(state?.raceControlState?.mode||"GREEN").toUpperCase();
  const rowIndex=new Map(rows.map((row,index)=>[text(row?.carId),index]));
  let changed=false;
  const next=cars.map((car)=>{
    if(car?.resources?.strategy?.aiControlled===false)return car;
    if(car?.dnf||car?.status==="finished"||car?.status==="dnf")return car;
    if(car?.pitState?.active)return car;
    const lap=finite(car?.completedLaps,0);
    if(lap<1||finite(car?.aiManager?.lap,-1)>=lap)return car;
    const index=rowIndex.get(text(car?.carId));
    if(index==null)return car;
    const row=rows[index];
    const behindRow=rows[index+1]||null;
    const sameLap=(other)=>other&&finite(other?.lapsBehind,0)===finite(row?.lapsBehind,0);
    const gapAheadMs=index>0&&sameLap(row)?finite(row?.intervalMs,null):null;
    const gapBehindMs=behindRow&&sameLap(behindRow)?finite(behindRow?.intervalMs,null):null;
    const lapsLeft=lapsLeftFor(state,car);
    const margin=fuelMargin(state,car,lapsLeft);
    changed=true;
    // Career difficulty: now and then the pit wall is slow to react and the
    // car runs another lap on its previous orders (never under SC/VSC).
    const errorProb=clamp(finite(car?.performance?.driver?.strategyErrorProb,0),0,0.5);
    if(errorProb>0&&!NEUTRAL_CONTROL.has(control)&&
       hashSeed(`${state?.seed??"rw2"}::ai-manager::${text(car?.carId)}::${lap}`)/4294967296<errorProb){
      return {...car,aiManager:{...(car.aiManager||{}),lap,reason:"hesitated"}};
    }
    const decision=raceAIDecision({car,lapsLeft,margin,gapAheadMs,gapBehindMs,control});
    return {
      ...car,
      resources:{...(car.resources||{}),paceMode:decision.paceMode,engineMode:decision.engineMode},
      commands:{...(car.commands||{}),battleMode:decision.battleMode},
      aiManager:{lap,reason:decision.reason,fuelMargin:Math.round(margin*1000)/1000},
    };
  });
  return changed?next:cars;
}
