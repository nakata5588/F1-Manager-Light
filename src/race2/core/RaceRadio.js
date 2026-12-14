// src/race2/core/RaceRadio.js
// Team radio for the player's cars: the driver calls in when the tyres go
// off, when they are finished, when the fuel will not reach the flag at the
// current pace, and when the engine runs too hot. Each call fires once, when
// its threshold is crossed between two steps (the next stint resets tyres).

import { raceEngineModeOf } from "./RaceDriverModes.js";

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const text=(value)=>String(value??"");

export const RADIO_TYRES_WORN_PCT=30;
export const RADIO_TYRES_FINISHED_PCT=15;
export const RADIO_ENGINE_HOT_C=108;

function running(car){
  return Boolean(car)&&!car?.dnf&&!["dnf","finished"].includes(text(car?.status));
}

function playerCar(car){
  return car?.resources?.strategy?.aiControlled===false;
}

function sameStint(previous,car){
  return text(previous?.tyre?.tyre_id)===text(car?.tyre?.tyre_id)&&
    finite(previous?.tyre?.stint_number,1)===finite(car?.tyre?.stint_number,1);
}

/** Fuel needed to reach the flag at the car's current pace and engine modes. */
export function raceFuelNeededKg(state,car){
  const length=Math.max(1,finite(state?.track?.lengthM,1));
  const laps=Math.max(1,Math.round(finite(state?.session?.lapLimit,state?.track?.laps??1)));
  const remainingKm=Math.max(0,length*laps-finite(car?.absoluteDistanceM,0))/1000;
  const burn=Math.max(0,finite(car?.resources?.fuelBurnKgPerKm,0));
  const pace=text(car?.resources?.paceMode||"balanced");
  const paceMult=pace==="attack"?1.05:pace==="conserve"?0.96:1;
  const power=Math.max(0,Math.min(100,finite(car?.performance?.car?.power,70)));
  return remainingKm*burn*paceMult*raceEngineModeOf(car).fuelMultiplier*(0.95+power/1000);
}

function fuelShort(state,car){
  if(car?.resources?.refuellingDeferred)return false;
  const burn=finite(car?.resources?.fuelBurnKgPerKm,0);
  if(!(burn>0))return false;
  return finite(car?.fuelKg,0)<raceFuelNeededKg(state,car);
}

function feedback(state,car,kind,payload={}){
  return {
    type:"driver_feedback",
    tick:Math.max(0,Math.floor(finite(state?.tick,0))),
    timeMs:Math.max(0,finite(state?.simulationTimeMs,0)),
    carIds:[car?.carId].filter(Boolean),
    driverIds:[car?.driverId].filter(Boolean),
    payload:{kind,lap:Math.max(1,Math.floor(finite(car?.lap,1))),...payload},
  };
}

/** Radio calls crossed during this step (previous state -> new cars). */
export function resolveRaceRadio(state,cars){
  const events=[];
  const previousById=new Map((state?.cars||[]).map((car)=>[text(car?.carId),car]));
  for(const car of cars||[]){
    if(!playerCar(car)||!running(car)||car?.pitState?.active)continue;
    const previous=previousById.get(text(car?.carId));
    if(!previous||!running(previous))continue;

    if(sameStint(previous,car)){
      const before=finite(previous?.tyre?.condition,100);
      const now=finite(car?.tyre?.condition,100);
      if(before>=RADIO_TYRES_FINISHED_PCT&&now<RADIO_TYRES_FINISHED_PCT){
        events.push(feedback(state,car,"tyres_finished",{tyreCondition:Math.round(now)}));
      }else if(before>=RADIO_TYRES_WORN_PCT&&now<RADIO_TYRES_WORN_PCT){
        events.push(feedback(state,car,"tyres_worn",{tyreCondition:Math.round(now)}));
      }
    }

    if(!fuelShort(state,previous)&&fuelShort(state,car)){
      events.push(feedback(state,car,"fuel_short",{
        fuelKg:Math.round(finite(car?.fuelKg,0)*10)/10,
        neededKg:Math.round(raceFuelNeededKg(state,car)*10)/10,
      }));
    }

    const hotBefore=finite(previous?.engineTemperature,90)>=RADIO_ENGINE_HOT_C;
    const hotNow=finite(car?.engineTemperature,90)>=RADIO_ENGINE_HOT_C;
    if(!hotBefore&&hotNow){
      events.push(feedback(state,car,"engine_hot",{
        engineTemperature:Math.round(finite(car?.engineTemperature,0)),
      }));
    }
  }
  return events;
}
