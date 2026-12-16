// src/race2/adapters/GameStateInputAdapter.js
import { getSaveSeed } from "../../core/random.js";
import { teamCarPerformance } from "../../domain/carPerformance.js";
import { conditionModifierBreakdown, qualifyingDriverScore, raceDriverScore } from "../../domain/driverPerformance.js";
import { driverDerivedRating, driverMistakePropensity } from "../../domain/driverDerivedRatings.js";
import { driverPerformanceEntries } from "../../domain/driverForm.js";
import { teamOrderComplianceProfile } from "../../domain/driverRelationshipConsequences.js";
import { managerGameplayEffects } from "../../domain/managerProfile.js";
import { tyresForTeam } from "../../domain/raceTyreModel.js";
import { carReliabilityProfile, mechanicalFailureChance } from "../../domain/carReliability.js";
import { eraRaceAttrition, seasonAverageReliability } from "../../domain/raceAttrition.js";
import { driverCondition } from "../../domain/driverRating.js";
import { difficultyProfile } from "../../domain/difficultyProfile.js";
import { racePenaltyRulesForYear } from "../../domain/racePenaltyRules.js";
import {
  accidentConditionalRetirementChance,
  accidentIncidentChance,
  buildTrackWeatherTimeline,
  raceControlRulesForYear,
} from "../../engine/RaceControlEngine.js";
import { buildTrackModel } from "../track/TrackModel.js";
import { setupFromPracticeResult } from "../../domain/carSetup.js";
import { setupTrimOffsets } from "../../domain/parcFerme.js";
import { trackSensitiveUpgradeModifier } from "../../domain/carCharacteristics.js";
import {
  RACE_WEEKEND_CONTRACT_VERSION,
  RACE_WEEKEND_ENGINES,
  cloneRaceContractValue,
  normalizeRaceWeekendEngineVersion,
} from "../contracts/raceContracts.js";

const text=(value)=>String(value??"");
const idOf=(row)=>text(row?.driver_id??row?.id);
const teamIdOf=(row)=>text(row?.team_id??row?.constructor_id??row?.team);

function finite(value,fallback=null){
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
}

function normalizedGp(gp,weekend){
  return {
    gp_id:text(gp?.gp_id??gp?.id??weekend?.gp_id)||null,
    name:gp?.gp_name??gp?.name??weekend?.gp_name??null,
    track_id:text(gp?.track_id??weekend?.track_id)||null,
    dateISO:gp?.dateISO??gp?.race_date??gp?.date??weekend?.raceDate??null,
  };
}

function normalizedEntries(gs,weekend){
  const source=Array.isArray(weekend?.entrants)&&weekend.entrants.length
    ?weekend.entrants
    :Array.isArray(gs?.raceEntryState?.entries)
      ?gs.raceEntryState.entries
      :[];
  return source.map((entry)=>({
    driverId:text(entry?.driver_id)||null,
    teamId:text(entry?.team_id)||null,
    carId:entry?.car_id==null?null:text(entry.car_id),
    status:entry?.status??null,
  }));
}

// Career difficulty acts on the AI only: driver pace, overtaking and defending.
function aiDriverAdjust(value,factor,isAi){
  if(value==null||!isAi||factor===1)return value;
  return Math.min(100,Math.max(0,value*factor));
}

function normalizedDrivers(gs,entries){
  const difficulty=difficultyProfile(gs);
  const playerTeamId=text(gs?.team?.team_id??gs?.team?.id);
  const driversById=new Map((gs?.drivers||[]).map((row)=>[idOf(row),row]));
  const ratingsById=new Map((gs?.driverRatings||[]).map((row)=>[idOf(row),row]));
  const teamByDriver=new Map(entries.filter((entry)=>entry.driverId).map((entry)=>[entry.driverId,entry.teamId]));
  const driversByTeam=new Map();
  for(const entry of entries){
    if(!entry?.driverId||!entry?.teamId)continue;
    if(!driversByTeam.has(entry.teamId))driversByTeam.set(entry.teamId,[]);
    driversByTeam.get(entry.teamId).push(entry.driverId);
  }
  return [...new Set(entries.map((entry)=>entry.driverId).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b))
    .map((driverId)=>{
      const rating=ratingsById.get(driverId)||{};
      const condition=conditionModifierBreakdown(gs,driverId);
      const teamId=teamByDriver.get(driverId)||teamIdOf(driversById.get(driverId))||null;
      const teammateId=(driversByTeam.get(teamId)||[]).find((id)=>id!==driverId)||null;
      const teamOrderCompliance=teammateId
        ?teamOrderComplianceProfile(gs,driverId,teammateId,{teamId})
        :null;
      // Practice confidence (live practice): steadier and fewer mistakes
      // when the driver trusts the car, the opposite when he does not.
      const confidence=finite(gs?.raceWeekendState?.car_setups?.[driverId]?.confidence,null);
      const confidenceShift=confidence==null?0:(confidence-50)/50;
      const consistency=finite(rating?.consistency,null);
      const mistakes=finite(driverMistakePropensity(rating,{performanceEntries:driverPerformanceEntries(gs,driverId)})?.value,null);
      const isAi=Boolean(teamId&&teamId!==playerTeamId);
      return {
        driverId,
        teamId,
        profile:cloneRaceContractValue(driversById.get(driverId)||{}),
        ratings:cloneRaceContractValue(rating),
        condition:cloneRaceContractValue(gs?.driverAttributes?.[driverId]||{}),
        availability:cloneRaceContractValue(gs?.driverAvailability?.[driverId]||null),
        performance:{
          raceScore:Number(aiDriverAdjust(raceDriverScore(rating,gs,driverId),difficulty.aiDriverMultiplier,isAi).toFixed(3)),
          qualifyingScore:Number(aiDriverAdjust(qualifyingDriverScore(rating,gs,driverId),difficulty.aiDriverMultiplier,isAi).toFixed(3)),
          conditionModifier:Number(Number(condition?.total||0).toFixed(3)),
          overtaking:aiDriverAdjust(finite(driverDerivedRating(rating,"overtaking"),null),difficulty.aiOvertakeBias,isAi),
          defending:aiDriverAdjust(finite(driverDerivedRating(rating,"defending"),null),difficulty.aiDefenceBias,isAi),
          mistakePropensity:mistakes==null?null:Math.max(0,mistakes-confidenceShift*4),
          raceIntelligence:finite(rating?.race_intelligence,60),
          aggression:finite(rating?.aggression??rating?.agression,null),
          tyreManagement:finite(rating?.tire_management,60),
          fuelManagement:finite(rating?.ers_fuel_management??rating?.resource_management,null),
          consistency:consistency==null?null:Math.min(100,Math.max(0,consistency+confidenceShift*6)),
          wetSkill:finite(rating?.wet_skill,null),
          startLaunch:finite(rating?.start_launch,null),
          pressureHandling:finite(rating?.pressure_handling??rating?.mentality,null),
          // Chance per lap that an AI pit wall keeps its previous orders.
          strategyErrorProb:isAi?difficulty.aiStrategyErrorProb:0,
          teamOrderCompliance:teamOrderCompliance?cloneRaceContractValue({
            teammateId,
            probability:finite(teamOrderCompliance?.probability,1),
            label:teamOrderCompliance?.label??null,
            atRisk:Boolean(teamOrderCompliance?.at_risk),
            reasons:teamOrderCompliance?.reasons??[],
          }):null,
        },
      };
    });
}

function garageCarsForTeam(gs,teamId){
  const tid=text(teamId);
  const playerTeamId=text(gs?.team?.team_id??gs?.team?.id);
  if(tid&&playerTeamId&&tid===playerTeamId)return gs?.garage?.cars||[];
  return gs?.aiTechnicalWorld?.teams?.[tid]?.garage?.cars||[];
}

export function managerAdjustedPitCrew(gs,teamId,pitCrew){
  if(!pitCrew||typeof pitCrew!=="object")return pitCrew??null;
  const effects=managerGameplayEffects(gs,{teamId});
  if(!effects.active)return {...pitCrew};
  const baseError=Math.max(0,finite(pitCrew?.effective_error_chance,pitCrew?.error_rate??0.05));
  return {...pitCrew,effective_error_chance:Number((baseError*effects.raceExecutionErrorMultiplier).toFixed(6)),manager_race_execution_multiplier:effects.raceExecutionErrorMultiplier};
}

// Career difficulty scales the AI pit crews' error chance.
function difficultyAdjustedPitCrew(pitCrew,multiplier){
  if(!pitCrew||typeof pitCrew!=="object"||multiplier===1)return pitCrew;
  const base=Math.max(0,finite(pitCrew?.effective_error_chance,pitCrew?.error_rate??0.05));
  return {...pitCrew,effective_error_chance:Number(Math.min(0.35,base*multiplier).toFixed(6)),difficulty_pit_error_multiplier:multiplier};
}

// The weekend setup for a car: the live-practice setup when the player ran
// practice live, otherwise the simulated practice result (every team).
function carWeekendSetup(gs,driverId){
  if(!driverId)return null;
  const weekend=gs?.raceWeekendState;
  const live=weekend?.car_setups?.[driverId];
  if(live)return live;
  const row=(weekend?.practice?.results||[]).find((result)=>text(result?.driver_id)===text(driverId));
  return setupFromPracticeResult(row);
}

// Weekend performance offsets in car rating points: how well this team's
// upgrades suit the circuit, and the player's team synergy.
function carWeekendOffset(gs,entry,playerTeamId){
  const weekend=gs?.raceWeekendState;
  const gp=(gs?.calendar||[])[Number(weekend?.roundIndex)||0]||null;
  let fit=0;
  try{
    fit=finite(trackSensitiveUpgradeModifier(gs,{teamId:entry.teamId,driverId:entry.driverId,gp}).modifier,0);
  }catch{
    fit=0;
  }
  const synergyRaw=entry.teamId&&entry.teamId===playerTeamId?finite(gs?.meta?.team?.synergy,0):0;
  const synergy=Math.max(-1.5,Math.min(1.5,synergyRaw*0.03));
  return Math.round((fit+synergy)*1000)/1000;
}

// RW2 mechanical risk: the season's historical mechanical DNF share
// (domain/raceAttrition), spread by this car's reliability against the
// season average. The legacy race paths keep their own calibration.
function raceMechanicalFailureChance(gs,driverId,profile){
  return mechanicalFailureChance(profile,{
    session:"race",
    fatigue:finite(driverCondition(gs,driverId)?.fatigue,0),
    eraMechanicalRate:eraRaceAttrition(gs?.activeYear)?.mechanical??null,
    seasonReliability:seasonAverageReliability(gs),
  });
}

function normalizedCars(gs,entries){
  const difficulty=difficultyProfile(gs);
  const seen=new Set();
  const cars=[];
  const playerTeamId=text(gs?.team?.team_id??gs?.team?.id);
  for(const entry of entries){
    if(!entry?.teamId||!entry?.carId||seen.has(entry.carId))continue;
    const car=(garageCarsForTeam(gs,entry.teamId)||[]).find((row)=>text(row?.id)===entry.carId);
    if(!car)continue;
    const performance=teamCarPerformance(gs,entry.teamId,entry.driverId||null);
    const setup=carWeekendSetup(gs,entry.driverId);
    const offset=carWeekendOffset(gs,entry,playerTeamId);
    // Parc fermé setup trim (2003 on): one-lap pace against race pace.
    const trim=entry.driverId?setupTrimOffsets(gs,entry.driverId):{qualifying:0,race:0};
    const selection=gs?.raceWeekendState?.race_strategy?.selections?.[entry.driverId]||null;
    const tyreOptions=tyresForTeam(gs,entry.teamId,{year:gs?.raceWeekendState?.year??gs?.activeYear,trackId:gs?.raceWeekendState?.track_id}).map((row)=>({tyre_id:text(row?.tyre_id??row?.id)||null,supplier:row?.supplier??null,compound_name:row?.compound_name??row?.compound??row?.name??null,category:row?.category??"dry",grip_index:finite(row?.grip_index,75),wear_rate:finite(row?.wear_rate,0.018),warmup_time_s:finite(row?.warmup_time_s,2.5),wet_efficiency:finite(row?.wet_efficiency,null)})).filter((row)=>row.tyre_id);
    const incidentRow=entry.driverId?{driver:{driver_id:entry.driverId}}:null;
    const reliabilityProfile=entry.driverId?carReliabilityProfile(gs,entry.teamId,entry.driverId,{carOverride:car}):null;
    const reliability=entry.driverId?{profile:cloneRaceContractValue(reliabilityProfile),mechanicalFailureChance:finite(raceMechanicalFailureChance(gs,entry.driverId,reliabilityProfile),0),accidentIncidentChance:finite(accidentIncidentChance(gs,incidentRow),0),accidentConditionalRetirementChance:finite(accidentConditionalRetirementChance(gs,incidentRow),0)}:null;
    seen.add(entry.carId);
    cars.push({carId:entry.carId,driverId:entry.driverId||null,teamId:entry.teamId,kind:car?.kind??null,state:cloneRaceContractValue(car),reliability:cloneRaceContractValue(reliability),resourceSetup:{strategy:cloneRaceContractValue({startTyreId:selection?.start_tyre_id??null,nextTyreId:selection?.next_tyre_id??null,drySpecificationLocked:Boolean(gs?.raceWeekendState?.race_strategy?.rules_snapshot?.dry_specification_locked),paceMode:selection?.pace_mode??"balanced",fuelPlan:selection?.fuel_plan??null,pitPlan:selection?.pit_plan??null,plannedStopLap:finite(selection?.planned_stop_lap,null),aiControlled:Boolean(entry.teamId&&entry.teamId!==playerTeamId)}),pitCrew:cloneRaceContractValue(difficultyAdjustedPitCrew(managerAdjustedPitCrew(gs,entry.teamId,gs?.raceStrategyWorld?.pitCrews?.[entry.teamId]??null),entry.teamId!==playerTeamId?difficulty.aiPitErrorMultiplier:1)),tyres:cloneRaceContractValue(tyreOptions)},performance:{overall:finite(performance?.overall,70),qualifying:finite(performance?.qualifying,70)+finite(setup?.qualifying_bonus,0)+offset+trim.qualifying,race:finite(performance?.race,70)+finite(setup?.race_bonus,0)+offset+trim.race,reliability:finite(performance?.reliability,75),chassis:finite(performance?.chassis,70),power:finite(performance?.power,70),fuelEfficiency:finite(performance?.source?.engine?.fuel_efficiency,null),technicalDelta:cloneRaceContractValue(performance?.technical_delta||{}),wearPenalty:cloneRaceContractValue(performance?.wear_penalty||{}),setup:cloneRaceContractValue(setup)}});
  }
  return cars.sort((a,b)=>a.carId.localeCompare(b.carId));
}

export function buildRaceWeekendInput(gs,{gp=null,engineVersion=null}={}){
  const weekend=gs?.raceWeekendState||null;
  const entries=normalizedEntries(gs,weekend);
  const lockedEngine=weekend?normalizeRaceWeekendEngineVersion(weekend.engine_version,{fallback:RACE_WEEKEND_ENGINES.LEGACY}):normalizeRaceWeekendEngineVersion(engineVersion,{fallback:RACE_WEEKEND_ENGINES.LEGACY});
  const roundIndex=finite(weekend?.roundIndex,finite(gs?.currentRound,0));
  const year=finite(weekend?.year,finite(gs?.activeYear,null));
  const track=buildTrackModel(gs,{gp,trackId:weekend?.track_id??gp?.track_id??null,year:weekend?.year??gs?.activeYear??gp?.year??null,trackSnapshot:weekend?.race_strategy?.track_snapshot??null});
  const weatherSnapshot=cloneRaceContractValue(weekend?.race_strategy?.weather_snapshot??weekend?.weekend_weather??{});
  const weatherSourceState={...gs,raceEntryState:{...(gs?.raceEntryState||{}),entries:entries.map((entry)=>({driver_id:entry.driverId,team_id:entry.teamId,car_id:entry.carId,status:entry.status}))}};
  const weatherTimeline=track?buildTrackWeatherTimeline(weatherSourceState,weatherSnapshot||{},{track_id:track.trackId,laps:track.laps,drainage_rating:finite(track?.traits?.drainage,0.5)}):[];
  const weather={...(weatherSnapshot||{}),timeline:cloneRaceContractValue(weatherTimeline)};
  return {schemaVersion:RACE_WEEKEND_CONTRACT_VERSION,engineVersion:lockedEngine,weekendKey:weekend?.key??null,seed:getSaveSeed(gs),year,round:finite(weekend?.round,roundIndex==null?null:roundIndex+1),gp:normalizedGp(gp,weekend),entries:cloneRaceContractValue(entries),drivers:normalizedDrivers(gs,entries),cars:normalizedCars(gs,entries),rules:cloneRaceContractValue({qualifying:weekend?.qualifying_rule_snapshot??null,race:weekend?.race_strategy?.rules_snapshot??null,points:gs?.pointsSystem??null,penalties:racePenaltyRulesForYear(year,Array.isArray(gs?.dbPenaltiesRules)&&gs.dbPenaltiesRules.length?gs.dbPenaltiesRules:gs?.penaltiesRules)}),track:cloneRaceContractValue(track),weather:cloneRaceContractValue(weather),raceControl:cloneRaceContractValue({rules:raceControlRulesForYear(year)}),startingGrid:cloneRaceContractValue(weekend?.startingGrid?.rows??weekend?.grid??[])};
}
