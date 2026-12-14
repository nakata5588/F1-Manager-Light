// src/race2/core/RacePenalties.js
// Race stewards for RW2: false starts, pit-lane speeding, unsafe releases and
// collisions.
//
// An offence opens an investigation on the car. The stewards decide it a little
// later (or as soon as the car finishes) and, if the season's rules sanction
// the offence, issue a time penalty (added to the race time at the flag) or a
// drive-through (served on the next pit entry; one still owed at the flag is
// converted to the pit-lane time loss). Everything is decided from the race
// seed, so live and fast simulation stay identical.

import { hashSeed } from "../../core/random.js";
import { pitLaneLossSeconds } from "../../domain/racePitModel.js";
import { racePenaltyRulesForYear } from "../../domain/racePenaltyRules.js";
import { raceJumpStart } from "./RaceDriverForm.js";

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,finite(value,min)));
const text=(value)=>String(value??"");

function unit(state,key){
  let h=hashSeed(`${state?.seed||"rw2"}::stewards::${key}`);
  h^=h>>>16;h=Math.imul(h,0x85ebca6b);
  h^=h>>>13;h=Math.imul(h,0xc2b2ae35);
  h^=h>>>16;
  return (h>>>0)/4294967296;
}
const attr=(car,key,fallback)=>clamp(finite(car?.performance?.driver?.[key],fallback),0,100);

export function emptyRacePenaltyState(){
  return {timeMs:0,pendingDriveThrough:null,investigations:[],history:[]};
}

export function racePenaltyStateOf(car){
  const row=car?.penaltyState;
  if(!row||typeof row!=="object")return emptyRacePenaltyState();
  return {
    timeMs:Math.max(0,finite(row.timeMs,0)),
    pendingDriveThrough:row.pendingDriveThrough??null,
    investigations:Array.isArray(row.investigations)?row.investigations:[],
    history:Array.isArray(row.history)?row.history:[],
  };
}

/** Penalty time (ms) to add to a car's race time. */
export function racePenaltyTimeMs(car){
  return Math.max(0,finite(car?.penaltyState?.timeMs,0));
}

/** The season's rules, carried on the race state (fallback: by track year). */
export function raceStatePenaltyRules(state){
  const rules=state?.penaltyRules;
  if(rules&&typeof rules==="object"&&!Array.isArray(rules))return rules;
  return racePenaltyRulesForYear(finite(state?.track?.year,null));
}

function event(type,state,car,payload={},otherCar=null){
  return {
    type,
    tick:Math.max(0,Math.floor(finite(state?.tick,0))),
    timeMs:Math.max(0,finite(state?.simulationTimeMs,0)),
    carIds:[car?.carId,otherCar?.carId].filter(Boolean),
    driverIds:[car?.driverId,otherCar?.driverId].filter(Boolean),
    payload,
  };
}

function running(car){
  return Boolean(car)&&!car?.dnf&&!["dnf","finished"].includes(text(car?.status));
}

// Probability that the stewards find the driver guilty once they look at it.
function guiltProbability(state,car,offence,context={}){
  if(offence==="causing_collision"){
    const aggression=attr(car,"aggression",60);
    const base=0.2+Math.max(0,aggression-55)*0.008+(context.damage?0.25:0)-(context.launch?0.12:0);
    return clamp(base,0.06,0.7);
  }
  // Timing loops, transponders and the pit-lane speed trap leave no doubt.
  return 1;
}

function openInvestigation(state,car,offence,context={}){
  const nowMs=Math.max(0,finite(state?.simulationTimeMs,0));
  const key=`${offence}:${car?.carId}:${context.key??state?.tick}`;
  const delayMs=offence==="jump_start"
    ?60000+unit(state,`delay:${key}`)*60000
    :30000+unit(state,`delay:${key}`)*60000;
  return {
    id:key,
    offence,
    openedAtMs:Math.round(nowMs),
    decideAtMs:Math.round(nowMs+delayMs),
    lap:Math.max(1,Math.floor(finite(car?.lap,1))),
    otherCarId:context.otherCarId??null,
    otherDriverId:context.otherDriverId??null,
    guilty:unit(state,`verdict:${key}`)<guiltProbability(state,car,offence,context),
  };
}

function withInvestigation(car,investigation){
  const penaltyState=racePenaltyStateOf(car);
  if(penaltyState.investigations.some((row)=>row?.id===investigation.id))return car;
  if(penaltyState.history.some((row)=>row?.id===investigation.id))return car;
  return {
    ...car,
    penaltyState:{
      ...penaltyState,
      investigations:[...penaltyState.investigations,investigation],
    },
  };
}

function applySanction(state,car,investigation,rule){
  const penaltyState=racePenaltyStateOf(car);
  const finished=text(car?.status)==="finished";
  const laneLossMs=Math.round(pitLaneLossSeconds(state?.track,24)*1000);
  let type=rule.type;
  let addedMs=0;
  let pendingDriveThrough=penaltyState.pendingDriveThrough;
  let status="applied";
  if(type==="time"){
    addedMs=Math.round(finite(rule.valueS,0)*1000);
  }else if(finished||pendingDriveThrough){
    // Too late to serve it on track: the pit-lane loss goes on the race time.
    addedMs=laneLossMs;
    type="drive_through";
    status="converted";
  }else{
    const length=Math.max(1,finite(state?.track?.lengthM,1));
    pendingDriveThrough={
      offence:investigation.offence,
      ruleId:rule.ruleId,
      issuedLap:Math.max(1,Math.floor(finite(car?.lap,1))),
      notBeforeAbsoluteM:Math.round(finite(car?.absoluteDistanceM,0)+length*0.3),
    };
    status="pending";
  }
  const record={
    id:investigation.id,
    offence:investigation.offence,
    ruleId:rule.ruleId,
    type,
    valueS:type==="time"?finite(rule.valueS,0):null,
    addedMs,
    lap:investigation.lap,
    decidedLap:Math.max(1,Math.floor(finite(car?.lap,1))),
    otherDriverId:investigation.otherDriverId,
    status,
  };
  return {
    car:{
      ...car,
      penaltyState:{
        ...penaltyState,
        timeMs:penaltyState.timeMs+addedMs,
        pendingDriveThrough,
        investigations:penaltyState.investigations.filter((row)=>row?.id!==investigation.id),
        history:[...penaltyState.history,record],
      },
    },
    record,
  };
}

function closeInvestigation(car,investigation,outcome){
  const penaltyState=racePenaltyStateOf(car);
  return {
    ...car,
    penaltyState:{
      ...penaltyState,
      investigations:penaltyState.investigations.filter((row)=>row?.id!==investigation.id),
      history:[...penaltyState.history,{
        id:investigation.id,
        offence:investigation.offence,
        type:null,
        addedMs:0,
        lap:investigation.lap,
        otherDriverId:investigation.otherDriverId,
        status:outcome,
      }],
    },
  };
}

function convertOwedDriveThrough(state,car){
  const penaltyState=racePenaltyStateOf(car);
  if(!penaltyState.pendingDriveThrough||text(car?.status)!=="finished")return null;
  const addedMs=Math.round(pitLaneLossSeconds(state?.track,24)*1000);
  return {
    ...car,
    penaltyState:{
      ...penaltyState,
      timeMs:penaltyState.timeMs+addedMs,
      pendingDriveThrough:null,
      history:penaltyState.history.map((row)=>
        row?.status==="pending"&&row?.type==="drive_through"
          ?{...row,status:"converted",addedMs}
          :row
      ),
    },
  };
}

/**
 * Open investigations from this step's events, decide the ones that are due
 * and settle drive-throughs still owed at the flag.
 */
export function resolveRacePenalties(state,cars,stepEvents=[]){
  const rules=raceStatePenaltyRules(state);
  const offences=Object.keys(rules||{});
  if(!offences.length)return {cars,events:[]};

  let next=[...(cars||[])];
  const index=new Map(next.map((car,i)=>[text(car?.carId),i]));
  const get=(id)=>{const i=index.get(text(id));return i==null?null:next[i];};
  const put=(car)=>{const i=index.get(text(car?.carId));if(i!=null)next[i]=car;};
  const events=[];
  const open=(car,offence,context)=>{
    if(!rules[offence]||!car)return;
    const investigation=openInvestigation(state,car,offence,context);
    const updated=withInvestigation(car,investigation);
    if(updated===car)return;
    put(updated);
    events.push(event("penalty_investigation",state,updated,{
      offence,
      lap:investigation.lap,
    },context.otherCar??null));
  };

  // False starts: judged on the first step of the race.
  if(rules.jump_start&&Math.floor(finite(state?.tick,0))===0){
    for(const car of [...next]){
      if(running(car)&&raceJumpStart(state,car))open(car,"jump_start",{key:"start"});
    }
  }

  const damagedBy=new Map();
  for(const row of stepEvents||[]){
    if(text(row?.type)!=="damage"||text(row?.payload?.source)!=="contact")continue;
    const attempt=text(row?.payload?.sourceAttemptId);
    if(!attempt)continue;
    for(const id of row?.carIds||[])damagedBy.set(`${attempt}:${text(id)}`,true);
  }
  const activePitCars=new Set(
    next.filter((car)=>car?.pitState?.active&&!car?.pitState?.service?.drive_through)
      .map((car)=>text(car?.carId))
  );

  for(const row of stepEvents||[]){
    const type=text(row?.type);
    if(type==="contact"&&rules.causing_collision){
      const [attackerId,defenderId]=(row?.carIds||[]).map(text);
      const attacker=get(attackerId);
      const defender=get(defenderId);
      if(!running(attacker)||!defender)continue;
      const attempt=text(row?.payload?.attemptId)||String(row?.tick??"");
      open(attacker,"causing_collision",{
        key:attempt,
        otherCar:defender,
        otherCarId:defender?.carId??null,
        otherDriverId:defender?.driverId??null,
        damage:damagedBy.has(`${attempt}:${defenderId}`),
        launch:Boolean(row?.payload?.launch),
      });
    }else if(type==="pit_entry"&&rules.pit_speeding&&!row?.payload?.driveThrough){
      const car=get(row?.carIds?.[0]);
      if(!car)continue;
      const consistency=attr(car,"consistency",65);
      const mistakes=attr(car,"mistakePropensity",25);
      const chance=clamp(0.003+Math.max(0,mistakes-25)*0.0002+(100-consistency)*0.00004,0.002,0.02);
      const stop=finite(row?.payload?.stopSequence,0);
      if(unit(state,`speeding:${car?.carId}:${stop}`)<chance){
        open(car,"pit_speeding",{key:`stop-${stop}`});
      }
    }else if(type==="pit_service_completed"&&rules.unsafe_release){
      const car=get(row?.carIds?.[0]);
      if(!car)continue;
      const crew=car?.resources?.pitCrew||{};
      const traffic=[...activePitCars].some((id)=>id!==text(car?.carId));
      const crewError=clamp(finite(crew?.effective_error_chance,crew?.error_rate??0.05),0,0.35);
      const chance=traffic
        ?0.02+crewError*0.3+(row?.payload?.crewError?0.08:0)
        :0.001;
      const stop=finite(row?.payload?.stopSequence,0);
      if(unit(state,`release:${car?.carId}:${stop}`)<chance){
        open(car,"unsafe_release",{key:`stop-${stop}`});
      }
    }
  }

  const nowMs=Math.max(0,finite(state?.simulationTimeMs,0));
  for(const original of [...next]){
    let car=original;
    const penaltyState=racePenaltyStateOf(car);
    const finished=text(car?.status)==="finished";
    const retired=Boolean(car?.dnf||text(car?.status)==="dnf");
    for(const investigation of penaltyState.investigations){
      if(!retired&&!finished&&finite(investigation?.decideAtMs,0)>nowMs)continue;
      const rule=rules[investigation.offence];
      if(retired){
        car=closeInvestigation(car,investigation,"retired");
        continue;
      }
      if(!investigation.guilty||!rule){
        car=closeInvestigation(car,investigation,"no_action");
        events.push(event("penalty_no_action",state,car,{
          offence:investigation.offence,
          lap:investigation.lap,
        }));
        continue;
      }
      const applied=applySanction(state,car,investigation,rule);
      car=applied.car;
      events.push(event("penalty_issued",state,car,{
        offence:investigation.offence,
        ruleId:applied.record.ruleId,
        penaltyType:applied.record.type,
        valueS:applied.record.type==="time"
          ?applied.record.valueS
          :applied.record.status==="converted"?Math.round(applied.record.addedMs/1000):null,
        converted:applied.record.status==="converted",
        lap:investigation.lap,
        otherDriverId:investigation.otherDriverId,
      }));
    }
    const converted=convertOwedDriveThrough(state,car);
    if(converted){
      car=converted;
      events.push(event("penalty_issued",state,car,{
        offence:racePenaltyStateOf(original).pendingDriveThrough?.offence??null,
        penaltyType:"drive_through",
        valueS:Math.round(pitLaneLossSeconds(state?.track,24)),
        converted:true,
      }));
    }
    if(car!==original)put(car);
  }

  return {cars:next,events};
}

/** Short summary of a car's penalties for views and results. */
export function racePenaltySummary(car){
  const penaltyState=racePenaltyStateOf(car);
  return {
    time_s:Math.round(penaltyState.timeMs/100)/10,
    drive_through_pending:Boolean(penaltyState.pendingDriveThrough),
    under_investigation:penaltyState.investigations.length>0,
    penalties:penaltyState.history
      .filter((row)=>row?.type)
      .map((row)=>({
        offence:row.offence,
        type:row.type,
        value_s:row.type==="time"?finite(row.valueS,null):null,
        added_s:Math.round(finite(row.addedMs,0)/100)/10,
        lap:finite(row.lap,null),
        status:row.status,
      })),
  };
}
