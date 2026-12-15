// src/domain/raceEntry.js
import { isRaceDriverContract, isReserveDriverContract, normalizedContractRole } from "./contractRoles.js";
import { contractActiveForYear, preferLiveRows } from "./liveContracts.js";
import {
  carForRaceSlot,
  carReadinessForDate,
  reserveCarReadinessForDate,
} from "./carAvailability.js";

const unwrap=(v)=>{
  if(v&&typeof v==="object"&&!Array.isArray(v)){
    if(v.result!==undefined&&v.result!==null&&v.result!=="")return unwrap(v.result);
    if(v.value!==undefined&&v.value!==null&&v.value!=="")return unwrap(v.value);
  }
  return v;
};

const pick=(o,keys,fb=undefined)=>{
  for(const k of keys){
    const v=unwrap(o?.[k]);
    if(v!==undefined&&v!==null&&v!=="")return v;
  }
  return fb;
};

const driverIdOf=(row)=>String(pick(row,["driver_id","person_id","id"],""));
const teamIdOf=(row)=>String(pick(row,["team_id","constructor_id","team","constructor","id"],""));
const contractsOf=(gs)=>preferLiveRows(gs,"contracts","dbContracts");

function dateOnly(value){
  const s=String(value||"");
  return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(0,10):"";
}

function gpDateISO(gp){
  return dateOnly(pick(gp,["dateISO","date","race_date","raceDate","start_date","end_date"],""));
}

function seatRank(contract,index){
  const role=normalizedContractRole(contract);
  if(/(^|_)(main|lead|first)(_|$)/.test(role))return 0;
  if(/(^|_)(second|driver_?2)(_|$)/.test(role))return 1;
  const explicit=Number(pick(contract,["seat","seat_number","order","priority"],NaN));
  return Number.isFinite(explicit)?10+explicit:100+index;
}

function availabilityRecord(gs,driverId){
  const source=gs?.driverAvailability;
  if(Array.isArray(source)){
    return source.find((row)=>driverIdOf(row)===String(driverId))||null;
  }
  if(source&&typeof source==="object"){
    return source[String(driverId)]??source[driverId]??null;
  }
  return null;
}

export function driverAvailabilityForRace(gs,driverId,gp){
  if(!driverId)return {available:false,status:"vacant",reason:"no_contracted_driver"};

  const rec=availabilityRecord(gs,driverId);
  if(!rec)return {available:true,status:"available",reason:null};

  const status=String(pick(rec,["status","availability_status"],"available")).toLowerCase();
  const raceDate=gpDateISO(gp);
  const from=dateOnly(pick(rec,["unavailableFrom","unavailable_from","from","start_date"],""));
  const to=dateOnly(pick(rec,["expectedReturnDate","expected_return_date","until","end_date"],""));

  if(raceDate){
    if(from&&raceDate<from)return {available:true,status:"available",reason:null};
    if(to&&raceDate>=to)return {available:true,status:"available",reason:null};
  }

  if(["","available","fit","active","cleared"].includes(status)){
    return {available:true,status:status||"available",reason:null};
  }

  const unavailable=["injured","injury","suspended","unavailable","medical","retired","withdrawn","deceased"];
  if(unavailable.includes(status)){
    return {
      available:false,
      status,
      reason:String(pick(rec,["reason","availability_reason","note"],status)),
    };
  }

  return {available:true,status,reason:null};
}

export function isDriverAvailableForRace(gs,driverId,gp){
  return driverAvailabilityForRace(gs,driverId,gp).available;
}

function activeContractsByRole(gs,teamId,rolePredicate){
  const year=Number(gs?.activeYear);
  return contractsOf(gs)
    .filter((contract)=>teamIdOf(contract)===String(teamId))
    .filter(rolePredicate)
    .filter((contract)=>!Number.isFinite(year)||contractActiveForYear(contract,year));
}

export function activeRaceContracts(gs,teamId){
  return activeContractsByRole(gs,teamId,isRaceDriverContract)
    .map((contract,index)=>({contract,index}))
    .sort((a,b)=>seatRank(a.contract,a.index)-seatRank(b.contract,b.index))
    .map(({contract})=>contract);
}

export function activeReserveContracts(gs,teamId){
  return activeContractsByRole(gs,teamId,isReserveDriverContract);
}

function temporaryAssignment(gs,gpId,teamId,slot){
  return (gs?.temporaryDriverAssignments||[]).find((assignment)=>
    String(assignment?.gp_id||"")===String(gpId) &&
    String(assignment?.team_id||"")===String(teamId) &&
    Number(assignment?.car_slot)===Number(slot) &&
    String(assignment?.status||"active").toLowerCase()==="active"
  )||null;
}

function teamIdsForEntries(gs){
  const explicit=(gs?.teams||[]).map(teamIdOf).filter(Boolean);
  if(explicit.length)return [...new Set(explicit)];
  return [...new Set(
    contractsOf(gs)
      .filter(isRaceDriverContract)
      .map(teamIdOf)
      .filter(Boolean)
  )];
}

function normalizedTeamEntryLimits(value){
  const out=new Map();
  if(Array.isArray(value)){
    for(const row of value){
      const teamId=String(row?.team_id??row?.team??"");
      const limit=Number(row?.entries??row?.cars??row?.limit);
      if(teamId&&Number.isFinite(limit))out.set(teamId,Math.max(0,Math.min(2,Math.round(limit))));
    }
    return out;
  }
  if(value&&typeof value==="object"){
    for(const [teamId,raw] of Object.entries(value)){
      const limit=Number(raw);
      if(teamId&&Number.isFinite(limit))out.set(String(teamId),Math.max(0,Math.min(2,Math.round(limit))));
    }
  }
  return out;
}

export function buildRaceEntryState(gs,{gp,roundIndex,teamEntryLimits=null}={}){
  const year=Number(gs?.activeYear)||Number(pick(gp,["year","season_year"],NaN))||null;
  const round=Number.isFinite(Number(roundIndex))?Number(roundIndex)+1:Number(pick(gp,["round"],NaN))||null;
  const gpFallback=round?"round_"+round:"gp";
  const gpId=String(pick(gp,["gp_id","id","track_id"],gpFallback));
  const entries=[];
  const entryLimits=normalizedTeamEntryLimits(teamEntryLimits);
  const playerTeamId=String(gs?.team?.team_id??gs?.team?.id??"");

  for(const teamId of teamIdsForEntries(gs)){
    const contracts=activeRaceContracts(gs,teamId);
    const reserveContracts=activeReserveContracts(gs,teamId);
    const usedReserveIds=new Set();
    // Historical entry limits (a team that ran one car at an event) describe
    // what happened, not a rule. The player's team runs a second car when it
    // has two race drivers under contract.
    const historicalLimit=entryLimits.has(String(teamId))?entryLimits.get(String(teamId)):2;
    const playerTeam=String(teamId)===playerTeamId;
    const slotLimit=playerTeam&&historicalLimit>0
      ?Math.max(historicalLimit,Math.min(2,contracts.length))
      :historicalLimit;
    const targetDate=gpDateISO(gp)||null;
    const reserveCar=reserveCarReadinessForDate(gs,teamId,targetDate);
    let reserveCarUsed=false;

    for(let slot=1;slot<=slotLimit;slot+=1){
      const contract=contracts[slot-1]||null;
      const contractedDriverId=contract?driverIdOf(contract):null;
      const availability=driverAvailabilityForRace(gs,contractedDriverId,gp);

      const primaryCar=carForRaceSlot(gs,teamId,slot);
      const primaryReadiness=carReadinessForDate(gs,teamId,primaryCar,targetDate);
      let assignedCar=primaryCar;
      let carSource="primary";
      let carReadiness=primaryReadiness;

      if(!primaryReadiness.available&&reserveCar.available&&!reserveCarUsed){
        assignedCar=reserveCar.car;
        carSource="reserve_car";
        carReadiness=reserveCar;
        reserveCarUsed=true;
      }

      if(!carReadiness.available){
        entries.push({
          team_id:String(teamId),
          car_slot:slot,
          car_id:primaryCar?.id||null,
          original_car_id:primaryCar?.id||null,
          car_source:"unavailable",
          car_status:carReadiness.status,
          car_availability_reason:carReadiness.reason,
          driver_id:null,
          contracted_driver_id:contractedDriverId?String(contractedDriverId):null,
          entry_type:"car_unavailable",
          replacement_for_driver_id:null,
          replacement_contract_id:null,
          temporary_assignment_id:null,
          status:"car_unavailable",
          availability_status:"car_unavailable",
          availability_reason:carReadiness.reason,
        });
        continue;
      }

      let driverId=contractedDriverId&&availability.available?String(contractedDriverId):null;
      let entryType=driverId?"contracted":null;
      let replacementFor=null;
      let replacementContractId=null;

      if(!driverId){
        const reserve=reserveContracts.find((candidate)=>{
          const reserveId=driverIdOf(candidate);
          return reserveId &&
            !usedReserveIds.has(reserveId) &&
            driverAvailabilityForRace(gs,reserveId,gp).available;
        })||null;

        if(reserve){
          const reserveId=driverIdOf(reserve);
          usedReserveIds.add(reserveId);
          driverId=reserveId;
          entryType="reserve_replacement";
          replacementFor=contractedDriverId?String(contractedDriverId):null;
          replacementContractId=String(pick(reserve,["contract_id","id"],""))||null;
        }
      }

      let temporaryAssignmentId=null;
      if(!driverId){
        const assignment=temporaryAssignment(gs,gpId,teamId,slot);
        const tempDriverId=String(assignment?.driver_id||"");
        if(tempDriverId&&driverAvailabilityForRace(gs,tempDriverId,gp).available){
          driverId=tempDriverId;
          entryType="emergency_substitute";
          replacementFor=assignment?.replaces_driver_id||contractedDriverId||null;
          temporaryAssignmentId=String(assignment?.id||"")||null;
        }
      }

      const confirmed=Boolean(driverId);
      entries.push({
        team_id:String(teamId),
        car_slot:slot,
        car_id:assignedCar?.id||null,
        original_car_id:primaryCar?.id||assignedCar?.id||null,
        car_source:carSource,
        car_status:carReadiness.status,
        car_availability_reason:carReadiness.reason,
        driver_id:confirmed?String(driverId):null,
        contracted_driver_id:contractedDriverId?String(contractedDriverId):null,
        entry_type:entryType,
        replacement_for_driver_id:replacementFor,
        replacement_contract_id:replacementContractId,
        temporary_assignment_id:temporaryAssignmentId,
        status:confirmed?"confirmed":"vacant",
        availability_status:availability.status,
        availability_reason:availability.reason,
      });
    }
  }

  return {
    gp_id:gpId,
    year,
    round,
    dateISO:gpDateISO(gp)||null,
    entry_limits:Object.fromEntries(entryLimits),
    entries,
  };
}

export function raceEntryDriverIds(raceEntryState){
  return (raceEntryState?.entries||[])
    .filter((entry)=>entry?.status==="confirmed"&&entry?.driver_id)
    .map((entry)=>String(entry.driver_id));
}

export function raceEntryTeamForDriver(raceEntryState,driverId){
  const entry=(raceEntryState?.entries||[]).find((row)=>String(row?.driver_id||"")===String(driverId));
  return entry?.team_id?String(entry.team_id):null;
}
