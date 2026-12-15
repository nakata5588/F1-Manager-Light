// src/domain/carSetup.js
// Car setup by era: which controls exist, what each circuit wants, what the
// engineer proposes and what a setup does to the car on track.
//
// Values are 0–100 sliders. Each circuit has an optimum per control (worked
// out from its corner profile, so it is physical and repeatable). Distance
// from the optimum lowers the setup quality, which costs grip everywhere.
// Wing and gearing also carry a real trade-off: more wing helps corners and
// hurts top speed; longer gearing helps top speed and hurts acceleration.

import { hashSeed } from "../core/random.js";
import { setupControlsForYear } from "./seasonRules.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
const round=(value,digits=4)=>Number(finite(value,0).toFixed(digits));

export const SETUP_CONTROLS=Object.freeze({
  wing:Object.freeze({id:"wing",label:"Wings",low:"Low downforce",high:"High downforce"}),
  gearing:Object.freeze({id:"gearing",label:"Gear ratios",low:"Short (acceleration)",high:"Long (top speed)"}),
  suspension:Object.freeze({id:"suspension",label:"Suspension",low:"Soft",high:"Stiff"}),
  ride_height:Object.freeze({id:"ride_height",label:"Ride height",low:"Low",high:"High"}),
  brake_balance:Object.freeze({id:"brake_balance",label:"Brake balance",low:"Rear",high:"Front"}),
  differential:Object.freeze({id:"differential",label:"Differential",low:"Open",high:"Locked"}),
});

// Setup controls by era live in seasonRules.js.
export { setupControlsForYear };

const optimumCache=new WeakMap();

/**
 * What the circuit wants. Wing and gearing follow the corner profile (how
 * much of the lap is spent cornering, how long the straights are); the other
 * controls are circuit character, fixed per circuit and year.
 */
export function trackSetupOptimum(track){
  if(track&&typeof track==="object"&&optimumCache.has(track))return optimumCache.get(track);
  const samples=Array.isArray(track?.speedProfile?.samples)?track.speedProfile.samples:[];
  let cornerShare=0.45;
  let straightShare=0.35;
  if(samples.length>1){
    const severities=samples.map((row)=>clamp(row?.severity,0,1));
    cornerShare=severities.reduce((sum,value)=>sum+value,0)/severities.length;
    straightShare=severities.filter((value)=>value<0.12).length/severities.length;
  }
  const key=`${track?.trackId??track?.track_id??"track"}:${track?.year??""}`;
  const character=(salt)=>35+(hashSeed(`${key}:setup:${salt}`)/4294967296)*30;
  const optimum={
    wing:round(clamp(15+cornerShare*130,10,90),1),
    gearing:round(clamp(25+straightShare*80,15,85),1),
    suspension:round(character("suspension"),1),
    ride_height:round(character("ride_height"),1),
    brake_balance:round(character("brake_balance"),1),
    differential:round(character("differential"),1),
  };
  if(track&&typeof track==="object")optimumCache.set(track,optimum);
  return optimum;
}

/** Setup quality 0–1 for the controls of the era (1 = on the optimum). */
export function setupQuality(values,optimum,year){
  const controls=setupControlsForYear(year);
  if(!controls.length)return 1;
  const error=controls.reduce((sum,id)=>{
    const delta=(clamp(values?.[id],0,100)-finite(optimum?.[id],50))/50;
    return sum+delta*delta;
  },0)/controls.length;
  return round(clamp(1-error*4,0,1),4);
}

// Quality a competent team reaches after a normal practice: the reference
// for AI teams and for weekends without a recorded setup. A team that runs
// practice well beats it; one that starts from the engineer's first guess
// (or gets the setup wrong) falls short of it.
export const DEFAULT_SETUP_QUALITY=0.92;

/**
 * Effect of a setup on the car: multipliers for straight-line speed,
 * corner speed and acceleration. `values` null means an average setup.
 */
export function setupEffects(values,optimum,year,{quality:qualityOverride=null}={}){
  const controls=setupControlsForYear(year);
  // Without slider values (simulated practice) the practice result gives the
  // quality directly; with neither, an average setup.
  const quality=values
    ?setupQuality(values,optimum,year)
    :clamp(finite(qualityOverride,DEFAULT_SETUP_QUALITY),0,1);
  // Imperfect setups lose grip: up to 4% corner speed at zero quality.
  // Normalised so an average setup (DEFAULT_SETUP_QUALITY) is exactly 1:
  // the calibrated pace model is unchanged for teams with no setup data.
  const relative=(weight)=>(1-weight*(1-quality))/(1-weight*(1-DEFAULT_SETUP_QUALITY));
  let corner=relative(0.04);
  let straight=relative(0.01);
  let acceleration=relative(0.05);
  if(values&&controls.includes("wing")){
    const delta=(clamp(values.wing,0,100)-finite(optimum?.wing,50))/50;
    corner*=1+0.010*delta;
    straight*=1-0.012*delta;
  }
  if(values&&controls.includes("gearing")){
    const delta=(clamp(values.gearing,0,100)-finite(optimum?.gearing,50))/50;
    straight*=1+0.008*delta;
    acceleration*=1-0.04*delta;
  }
  return {
    quality,
    straightMultiplier:round(clamp(straight,0.95,1.02),5),
    cornerMultiplier:round(clamp(corner,0.95,1.02),5),
    accelerationMultiplier:round(clamp(acceleration,0.9,1.05),5),
  };
}

/**
 * Setup from a simulated practice (no sliders): the practice model's setup
 * quality (0-100, centred near 92) becomes a quality factor around the
 * average reference, setup knowledge sets how much of it holds in the race,
 * and the programme bonuses are carried as small car performance offsets.
 */
export function setupFromPracticeResult(row){
  if(!row||row.setup_quality==null)return null;
  const quality=clamp(DEFAULT_SETUP_QUALITY+(finite(row.setup_quality,92)-92)*0.012,0.6,1);
  return {
    values:null,
    quality_factor:round(quality,4),
    race_weight:round(0.6+0.4*clamp(finite(row.setup_knowledge,50),0,100)/100,3),
    qualifying_bonus:round(finite(row.qualifying_bonus,0),3),
    race_bonus:round(finite(row.race_bonus,0),3),
    source:"practice_sim",
  };
}

/**
 * The race engineer's proposal: the optimum read through the team's
 * knowledge of the circuit. Low knowledge means a wider, but repeatable,
 * error (seeded by the weekend and driver).
 */
export function engineerSetupProposal(optimum,year,{knowledge=50,engineerSkill=60,seed="setup"}={}){
  const controls=setupControlsForYear(year);
  const k=clamp(knowledge,0,100)/100;
  const skill=clamp(engineerSkill,0,100)/100;
  const spread=Math.max(2,(1-k)*22*(1.15-skill*0.5));
  const values={};
  for(const id of controls){
    const unit=hashSeed(`${seed}:${id}`)/4294967296;
    values[id]=Math.round(clamp(finite(optimum?.[id],50)+(unit*2-1)*spread,0,100));
  }
  return values;
}

/** Smallest setup error (0-100 slider units) a driver can feel. */
export function setupFeedbackThreshold(technicalFeedback=60){
  return Math.max(3,16-clamp(technicalFeedback,0,100)*0.13);
}

/**
 * The engineer's next setup after a run, built from the driver's feedback on
 * the setup the car just ran: every control the driver could feel is moved
 * towards what the circuit wants. A driver with good technical feedback
 * feels smaller errors and judges their size better; a good race engineer
 * and more knowledge of the circuit turn that into a bigger, surer step.
 * Controls the driver could not feel stay where they are.
 */
export function feedbackSetupProposal(values,optimum,year,{
  technicalFeedback=60,engineerSkill=60,knowledge=50,seed="feedback",
}={}){
  const feel=clamp(technicalFeedback,0,100)/100;
  const skill=clamp(engineerSkill,0,100)/100;
  const known=clamp(knowledge,0,100)/100;
  const threshold=setupFeedbackThreshold(technicalFeedback);
  const out={};
  for(const id of setupControlsForYear(year)){
    const current=clamp(values?.[id]??50,0,100);
    const error=finite(optimum?.[id],50)-current;
    if(Math.abs(error)<threshold){
      out[id]=Math.round(current);
      continue;
    }
    // How far off the driver thinks it is: poor feedback misjudges the size.
    const misread=(hashSeed(`${seed}:${id}`)/4294967296*2-1)*(1-feel)*0.5;
    const step=clamp((0.45+0.3*skill+0.2*known)*(1+misread),0.2,1);
    out[id]=Math.round(clamp(current+error*step,0,100));
  }
  return out;
}

/**
 * Driver feedback for one control after running: direction and how sure the
 * driver is (technical feedback). Sensitive drivers spot smaller errors.
 */
export function setupFeedback(values,optimum,year,{technicalFeedback=60}={}){
  const threshold=setupFeedbackThreshold(technicalFeedback);
  const messages=[];
  for(const id of setupControlsForYear(year)){
    const delta=clamp(values?.[id],0,100)-finite(optimum?.[id],50);
    if(Math.abs(delta)<threshold)continue;
    const control=SETUP_CONTROLS[id];
    messages.push({
      control:id,
      direction:delta>0?"lower":"higher",
      strength:Math.abs(delta)>threshold*2.2?"clearly":"slightly",
      text:`${control.label}: ${Math.abs(delta)>threshold*2.2?"clearly":"slightly"} ${delta>0?"too "+control.high.toLowerCase():"too "+control.low.toLowerCase()}`,
    });
  }
  return messages;
}
