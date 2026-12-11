// src/race2/core/RaceDriverModes.js
// Player-controlled race modes for RW2: engine mode and battle mode.
// Pure helpers read by the dynamics, resources, incidents and passing modules.

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

/**
 * Engine modes. "push" buys straight-line speed with fuel, heat and a higher
 * chance of an engine-related failure; "save" does the opposite.
 */
export const RACE_ENGINE_MODES=Object.freeze({
  save:Object.freeze({id:"save",label:"Save engine",straightMultiplier:0.993,fuelMultiplier:0.94,temperatureDeltaC:-5,failureMultiplier:0.7}),
  normal:Object.freeze({id:"normal",label:"Normal",straightMultiplier:1,fuelMultiplier:1,temperatureDeltaC:0,failureMultiplier:1}),
  push:Object.freeze({id:"push",label:"Push engine",straightMultiplier:1.007,fuelMultiplier:1.07,temperatureDeltaC:6,failureMultiplier:1.7}),
});

/**
 * Battle modes. "attack" commits to more and earlier moves (more contact
 * risk); "defend" covers the line (harder to pass, some contact risk and a
 * small pace cost from defensive lines).
 */
export const RACE_BATTLE_MODES=Object.freeze({
  normal:Object.freeze({id:"normal",label:"Normal",aggressionDelta:0,overtakingDelta:0,defendingDelta:0,paceMultiplier:1}),
  attack:Object.freeze({id:"attack",label:"Attack",aggressionDelta:20,overtakingDelta:8,defendingDelta:0,paceMultiplier:1}),
  defend:Object.freeze({id:"defend",label:"Defend",aggressionDelta:10,overtakingDelta:0,defendingDelta:12,paceMultiplier:0.998}),
});

export function raceEngineModeOf(car){
  const id=String(car?.resources?.engineMode||"normal").toLowerCase();
  return RACE_ENGINE_MODES[id]||RACE_ENGINE_MODES.normal;
}

export function raceBattleModeOf(car){
  const id=String(car?.commands?.battleMode||"normal").toLowerCase();
  return RACE_BATTLE_MODES[id]||RACE_BATTLE_MODES.normal;
}

/** Driver performance as seen in wheel-to-wheel battles (battle mode applied). */
export function raceBattleDriver(car){
  const driver=car?.performance?.driver||{};
  const mode=raceBattleModeOf(car);
  if(mode.id==="normal")return driver;
  const clamp100=(value)=>Math.max(0,Math.min(100,value));
  return {
    ...driver,
    aggression:clamp100(finite(driver.aggression,60)+mode.aggressionDelta),
    overtaking:clamp100(finite(driver.overtaking,70)+mode.overtakingDelta),
    defending:clamp100(finite(driver.defending,70)+mode.defendingDelta),
  };
}

/** Team-mates told to hold position do not attack each other. */
export function raceTeamHoldActive(a,b){
  if(!a||!b||String(a?.teamId??"")!==String(b?.teamId??""))return false;
  return Boolean(a?.commands?.holdPosition||b?.commands?.holdPosition);
}
