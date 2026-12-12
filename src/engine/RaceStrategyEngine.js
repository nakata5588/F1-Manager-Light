// src/engine/RaceStrategyEngine.js
// RW4 — era-aware race strategy, tyres, weather and pit-stop simulation.
//
// Historical data is used only to seed/calibrate a new career. Once a value is
// materialised in raceStrategyWorld or raceWeekendState, the Save World is the
// source of truth and this engine will not overwrite it with historical outcomes.

import { rngFor } from "../core/random.js";
import { historicalTrackLapLengthKm } from "../domain/trackLayout.js";
import { historicalGrandPrixLaps } from "../data/historicalGrandPrixLaps.js";
import { combinedRacePerformance } from "../domain/driverPerformance.js";
import { driverCondition } from "../domain/driverRating.js";
import { staffStrategyDecisionDelta } from "../domain/staffPerformance.js";
import { raceEntryTeamForDriver } from "../domain/raceEntry.js";
import { incidentForDriver, raceControlAtLap } from "./RaceControlEngine.js";
import { incidentDamageStateThrough } from "./CarDamageEngine.js";
import { buildPitServiceSchedule } from "./PitServiceEngine.js";
import { aiPitRepairDecision } from "./AIPitRepairEngine.js";
import { applyPitTrafficModel } from "./PitTrafficEngine.js";
import { raceForecastForTeam, raceWeekendWeatherSession } from "./WeekendWeatherEngine.js";
import { aiTyreCrossoverDecision, tyreWeatherPenaltyForWetness } from "./TyreCrossoverEngine.js";
import {
  RACE_PACE_MODES,
  activeTyresForYear,
  legalTyresForChosenDrySpecification,
  optimalTyreTemperatureC,
  projectedTyreWearPerLap,
  tyreConditionEffects,
  tyresForTeam,
} from "../domain/raceTyreModel.js";
import {
  pitCrewEffectiveProfile as sharedPitCrewEffectiveProfile,
  pitCrewExecutionProfile,
} from "../domain/pitCrewTraining.js";

const clamp=(v,min=0,max=100)=>Math.max(min,Math.min(max,Number(v)||0));
const num=(v,fb=0)=>{const n=Number(v);return Number.isFinite(n)?n:fb;};
const idOf=(row)=>String(row?.driver_id??row?.driver?.driver_id??row?.id??"");
function retirementCutoff(plan,driverId,totalLaps){
  const incident=incidentForDriver(plan,driverId);
  if(!incident)return {
    incident:null,
    lap:null,
    sector:null,
    completedLaps:Math.max(0,Math.round(num(totalLaps,0))),
  };
  const laps=Math.max(1,Math.round(num(totalLaps,1)));
  const lap=Math.max(1,Math.min(laps,Math.round(num(incident?.lap,1))));
  const sector=Math.max(1,Math.min(3,Math.round(num(incident?.sector,1))));
  return {
    incident,
    lap,
    sector,
    completedLaps:Math.max(0,Math.min(laps,sector>=3?lap:lap-1)),
  };
}
const canon=(v)=>String(v??"").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g,"").replace(/[^a-z0-9]+/g," ").trim();

export { RACE_PACE_MODES, tyreConditionEffects, tyresForTeam, legalTyresForChosenDrySpecification };

export const PIT_PLANS=Object.freeze({
  no_stop:{id:"no_stop",label:"No planned stop"},
  adaptive:{id:"adaptive",label:"Adaptive"},
  one_stop:{id:"one_stop",label:"Planned one-stop"},
});

function eraRaceStrategyRules(yearInput){
  const year=Number(yearInput)||1980;
  if(year<=1981)return {
    era_id:"classic_non_stop",
    label:"Classic non-stop era",
    refuelling_allowed:false,
    refuelling_style:"prohibited",
    mandatory_dry_compounds:1,
    tyre_changes:"optional",
    default_pit_plan:"no_stop",
    undercut_strength:0.15,
    notes:"Race tyre changes are legal but normally reactive. No modern mandatory compound rule is applied.",
  };
  if(year<=1983)return {
    era_id:"early_refuelling",
    label:"Early refuelling strategy era",
    refuelling_allowed:true,
    refuelling_style:"optional_experimental",
    mandatory_dry_compounds:1,
    tyre_changes:"strategic",
    default_pit_plan:"adaptive",
    undercut_strength:0.55,
    notes:"Mid-race refuelling and deliberate tyre-stop strategies can be used.",
  };
  if(year<=1993)return {
    era_id:"no_refuelling",
    label:"Tyre strategy era",
    refuelling_allowed:false,
    refuelling_style:"prohibited",
    mandatory_dry_compounds:1,
    tyre_changes:"strategic",
    default_pit_plan:"adaptive",
    undercut_strength:0.70,
    notes:"In-race refuelling is unavailable; tyre stops remain strategic.",
  };
  if(year<=2006)return {
    // Confirmed for 2000: the driver retains one selected dry specification
    // across qualifying and race. Other years are not assumed by this change.
    dry_specification_locked:year===2000,
    era_id:"refuelling",
    label:"Refuelling era",
    refuelling_allowed:true,
    refuelling_style:"strategic_standard",
    mandatory_dry_compounds:1,
    tyre_changes:"strategic",
    default_pit_plan:"adaptive",
    undercut_strength:0.82,
    notes:"Fuel load and tyre strategy interact; no modern two-dry-compound obligation is imposed.",
  };
  if(year<=2009)return {
    era_id:"refuelling_two_compounds",
    label:"Refuelling and two-compound era",
    refuelling_allowed:true,
    refuelling_style:"strategic_standard",
    mandatory_dry_compounds:2,
    tyre_changes:"strategic",
    default_pit_plan:"one_stop",
    undercut_strength:0.90,
    notes:"Dry races require two dry specifications and in-race refuelling is available.",
  };
  return {
    era_id:"modern_no_refuelling",
    label:"Modern no-refuelling era",
    refuelling_allowed:false,
    refuelling_style:"prohibited",
    mandatory_dry_compounds:2,
    tyre_changes:"strategic",
    default_pit_plan:"one_stop",
    undercut_strength:1,
    notes:"Dry races require two dry specifications; in-race refuelling is unavailable.",
  };
}

// The season's `rules` table may set refuelling explicitly. A non-null value
// overrides the era default; null (most seasons today) keeps the era rule.
export function raceStrategyRulesForYear(yearInput,gs=null){
  const era=eraRaceStrategyRules(yearInput);
  const year=Number(yearInput)||1980;
  const rows=Array.isArray(gs?.rules)&&gs.rules.length?gs.rules:(Array.isArray(gs?.dbRules)?gs.dbRules:[]);
  const row=rows.find((r)=>{
    const from=Number(r?.year_from??r?.year??NaN);
    const to=Number(r?.year_to??r?.year??NaN);
    return Number.isFinite(from)&&year>=from&&year<=(Number.isFinite(to)?to:from);
  });
  const raw=row?.refueling_allowed??row?.refuelling_allowed;
  if(raw==null||raw==="")return era;
  const allowed=raw===true||raw===1||/^(1|true|yes|sim)$/i.test(String(raw));
  if(allowed===Boolean(era.refuelling_allowed))return era;
  return {
    ...era,
    refuelling_allowed:allowed,
    refuelling_style:allowed?"optional":"prohibited",
    default_pit_plan:allowed?(era.default_pit_plan==="no_stop"?"one_stop":era.default_pit_plan):"no_stop",
    rules_source:"season_rules",
  };
}

export function fuelStopTargetsForRace(rules={},fuelPlan="balanced",totalLaps=1){
  if(!rules?.refuelling_allowed)return [];
  const laps=Math.max(3,Math.round(num(totalLaps,1)));
  const clampLap=(fraction)=>Math.max(2,Math.min(laps-1,Math.round(laps*fraction)));
  const style=String(rules?.refuelling_style||"strategic_standard");
  const plan=String(fuelPlan||"balanced");

  // 1982-83: refuelling was a permitted strategic experiment rather than the
  // default shape of every race. Only an explicitly light start plans a stop.
  if(style==="optional_experimental"){
    return plan==="light_start"?[clampLap(0.52)]:[];
  }

  // 1994-2009: refuelling became a normal strategic tool. These targets are
  // deliberately generic rather than replaying historical stop patterns.
  if(style==="strategic_standard"){
    if(plan==="light_start"){
      return [...new Set([clampLap(0.34),clampLap(0.67)])];
    }
    if(plan==="heavy_start")return [clampLap(0.66)];
    return [clampLap(0.50)];
  }
  return [];
}

function teamId(team){return String(team?.team_id??team?.id??"");}
function teamName(team){return String(team?.team_name??team?.name??team?.short_name??teamId(team));}
function supplierNames(gs){
  return [...new Set(activeTyresForYear(gs).map((row)=>String(row?.supplier||"").trim()).filter(Boolean))];
}
function stableIndex(value,length){
  if(length<=1)return 0;
  let h=0;
  for(const ch of String(value??""))h=(Math.imul(h,31)+ch.charCodeAt(0))>>>0;
  return h%length;
}
function seededSupplierForTeam(team,year,suppliers){
  if(!suppliers.length)return null;
  if(suppliers.length===1)return suppliers[0];
  const name=canon(teamName(team));
  if(Number(year)===1980){
    if(/ferrari|renault/.test(name)&&suppliers.includes("Michelin"))return "Michelin";
    if(suppliers.includes("Goodyear"))return "Goodyear";
  }
  if(Number(year)===2004){
    if(/ferrari|jordan|minardi|sauber/.test(name)&&suppliers.includes("Bridgestone"))return "Bridgestone";
    if(/bar|mclaren|renault|toyota|williams|jaguar/.test(name)&&suppliers.includes("Michelin"))return "Michelin";
  }
  return suppliers[stableIndex(teamId(team)||name,suppliers.length)];
}
function facilityPitLevel(gs,tid){
  const userTeamId=teamId(gs?.team||{});
  if(String(tid)===userTeamId){
    const override=Number(gs?.hq?.facilityLevels?.pitcrew_training_level);
    if(Number.isFinite(override))return override;
  }
  const year=Number(gs?.activeYear);
  const rows=Array.isArray(gs?.facilities)?gs.facilities:(gs?.dbFacilities||[]);
  const row=(rows||[]).find((r)=>
    String(r?.team_id??r?.team??"")===String(tid)&&
    (!Number.isFinite(Number(r?.year))||Number(r?.year)===year)
  );
  return clamp(num(row?.pitcrew_training_level,5),1,10);
}
function seedPitCrew(gs,tid){
  const year=Number(gs?.activeYear);
  const historical=(gs?.dbPitcrewRoster||[]).find((row)=>
    String(row?.team_id??"")===String(tid)&&Number(row?.year)===year
  );
  if(historical){
    return {
      avg_time_s:clamp(num(historical.avg_time,6.8),2,18),
      consistency:clamp(num(historical.consistency,70)),
      error_rate:clamp(num(historical.error_rate,0.05),0,0.35),
      training_load:clamp(num(historical.training_load,50),0,100),
      fatigue:0,
      source:"career_seed",
    };
  }
  const level=facilityPitLevel(gs,tid);
  return {
    avg_time_s:Number(clamp(8.2-level*0.32,2.2,9).toFixed(2)),
    consistency:Math.round(clamp(48+level*5,40,95)),
    error_rate:Number(clamp(0.12-level*0.012,0.015,0.12).toFixed(3)),
    training_load:50,
    fatigue:0,
    source:"facility_seed",
  };
}

export function ensureRaceStrategyWorld(gs){
  if(!gs)return gs;
  const year=Number(gs?.activeYear)||1980;
  const suppliers=supplierNames(gs);
  const previous=gs?.raceStrategyWorld||{};
  const teamSuppliers={...(previous.teamSuppliers||{})};
  const pitCrews={...(previous.pitCrews||{})};

  for(const team of gs?.teams||[]){
    const tid=teamId(team);
    if(!tid)continue;
    const saved=teamSuppliers[tid];
    if(!saved||!suppliers.includes(saved)){
      teamSuppliers[tid]=seededSupplierForTeam(team,year,suppliers);
    }
    if(!pitCrews[tid])pitCrews[tid]=seedPitCrew(gs,tid);
  }

  return {
    ...gs,
    raceStrategyWorld:{
      version:1,
      created_year:previous.created_year??year,
      ...previous,
      teamSuppliers,
      pitCrews,
    },
  };
}

export function raceTrackProfile(gs,gp={}){
  const trackId=String(gp?.track_id??gs?.raceWeekendState?.track_id??"");
  const year=Number(gs?.activeYear??gp?.year);
  const layouts=Array.isArray(gs?.trackLayoutByYear)&&gs.trackLayoutByYear.length
    ?gs.trackLayoutByYear:(gs?.dbTrackLayoutByYear||[]);
  const layout=(layouts||[]).find((row)=>{
    if(trackId&&String(row?.track_id??row?.circuit_id??"")!==trackId)return false;
    const from=num(row?.year_from,row?.year??-Infinity);
    const to=num(row?.year_to,row?.year??Infinity);
    return (!Number.isFinite(year)||(year>=from&&year<=to));
  })||{};
  const cores=Array.isArray(gs?.coreTracks)&&gs.coreTracks.length?gs.coreTracks:(gs?.dbCoreTracks||[]);
  const core=(cores||[]).find((row)=>String(row?.track_id??row?.id??"")===trackId)||{};
  // Race Strategy and Race Simulation resolve historical circuit facts from
  // the same source; core_tracks holds only the current generic lap length.
  const historicalKm=historicalTrackLapLengthKm(trackId,year);
  const lapKm=Math.max(1,num(layout?.lap_length_km,historicalKm??gp?.lap_length_km??core?.lap_length_km??4.5));
  const eventLaps=gp?.laps??gp?.race_laps??historicalGrandPrixLaps(gp,year);
  const laps=Math.max(1,Math.round(num(eventLaps??layout?.laps,305/lapKm)));
  const pitLoss=Math.max(8,num(layout?.pit_lane_loss_s,gp?.pit_lane_loss_s??core?.pit_lane_loss_s??24));
  const tyreWear=clamp(num(core?.tyre_wear,50),0,100);
  const overtakingDifficulty=clamp(num(core?.overtaking_difficulty,50),0,100);
  return {
    track_id:trackId,
    lap_length_km:Number(lapKm.toFixed(3)),
    laps,
    race_distance_km:Number((lapKm*laps).toFixed(1)),
    pit_lane_loss_s:Number(pitLoss.toFixed(1)),
    tyre_wear:tyreWear,
    overtaking_difficulty:overtakingDifficulty,
    reference_lap_ms:Math.round((lapKm/165)*3600000),
  };
}

function raceDate(gp,gs){
  return String(gp?.race_date??gp?.dateISO??gp?.date??gs?.raceWeekendState?.raceDate??gs?.currentDateISO??"").slice(0,10);
}
function weatherProfile(gs,gp){
  const trackId=String(gp?.track_id??gs?.raceWeekendState?.track_id??"");
  const month=Number(raceDate(gp,gs).slice(5,7));
  const rows=gs?.dbWeatherProfiles||gs?.weatherProfiles||[];
  return rows.find((row)=>String(row?.track_id??"")===trackId&&Number(row?.month)===month)
    ||rows.find((row)=>String(row?.track_id??"")===trackId&&Number.isFinite(Number(row?.rain_chance)))
    ||null;
}
function explicitWeatherState(gp){
  const raw=canon(gp?.weather??gp?.conditions??gp?.condition??gp?.forecast??"");
  if(!raw)return null;
  if(/storm|extreme/.test(raw))return "STORM";
  if(/heavy rain|downpour/.test(raw))return "HEAVY_RAIN";
  if(/light rain|drizzle|shower/.test(raw))return "LIGHT_RAIN";
  if(/wet|rain/.test(raw))return "LIGHT_RAIN";
  if(/wind/.test(raw))return "WINDY";
  if(/cloud|overcast/.test(raw))return "CLOUDY";
  if(/sun|clear|dry/.test(raw))return "SUNNY";
  return null;
}
function weatherStateRisk(gs,state){
  const row=(gs?.dbWeatherStates||gs?.weatherStates||[]).find((r)=>String(r?.id)===String(state));
  if(row)return clamp(num(row?.crash_risk_ppm,1),0.5,4);
  return {SUNNY:1,CLOUDY:1,WINDY:1.2,LIGHT_RAIN:1.6,HEAVY_RAIN:2.4,STORM:3.2}[state]||1;
}
export function buildRaceWeatherSnapshot(gs,gp={},track=raceTrackProfile(gs,gp)){
  const weekendRace=raceWeekendWeatherSession(gs);
  if(weekendRace){
    const pctSegments=Array.isArray(weekendRace.segments)&&weekendRace.segments.length
      ?weekendRace.segments
      :[{from_pct:0,to_pct:1,state:weekendRace.state||"SUNNY"}];
    const segments=pctSegments.map((segment,index)=>{
      const from=Math.max(1,index===0?1:Math.floor(Number(segment.from_pct||0)*track.laps)+1);
      const to=index===pctSegments.length-1
        ?track.laps
        :Math.max(from,Math.floor(Number(segment.to_pct??1)*track.laps));
      return {from_lap:from,to_lap:Math.min(track.laps,to),state:segment.state||weekendRace.state||"SUNNY"};
    });
    return {
      source:"weekend_weather_world",
      state:weekendRace.state||segments[0]?.state||"SUNNY",
      avg_temp_c:num(weekendRace?.environment?.start_air_temp_c,weekendRace.air_temp_c??22),
      track_temp_c:num(weekendRace?.environment?.start_track_temp_c,weekendRace.track_temp_c??28),
      starting_air_temp_c:num(weekendRace?.environment?.start_air_temp_c,weekendRace.air_temp_c??22),
      starting_track_temp_c:num(weekendRace?.environment?.start_track_temp_c,weekendRace.track_temp_c??28),
      starting_visibility_index:num(weekendRace?.environment?.start_visibility_index,weekendRace.visibility_index??100),
      starting_spray_index:num(weekendRace?.environment?.start_spray_index,weekendRace.spray_index??0),
      rain_chance_pct:num(weekendRace.rain_chance_profile_pct,0),
      storm_chance_pct:num(weekendRace.storm_chance_profile_pct,0),
      wind_profile:weekendRace.wind_profile||"medium",
      wet_race:segments.some((s)=>/RAIN|STORM|WETTING/.test(String(s.state)))||num(weekendRace?.track?.start_wetness,0)>=0.18,
      starting_track_wetness:num(weekendRace?.track?.start_wetness,0),
      starting_grip_index:num(weekendRace?.track?.start_grip_index,weekendRace?.track?.grip_index??88),
      starting_rubber_level:num(weekendRace?.track?.start_rubber_level,weekendRace?.track?.rubber_level??12),
      rubber_level:num(weekendRace?.track?.start_rubber_level,weekendRace?.track?.rubber_level??12),
      rain_intensity:num(weekendRace?.rain_intensity,0),
      rain_band:weekendRace?.rain_band||null,
      segments,
    };
  }

  const year=Number(gs?.activeYear)||Number(gp?.year)||1980;
  const gpId=String(gp?.gp_id??gp?.id??gp?.track_id??"race");
  const rng=rngFor(gs,`${year}-${gpId}-rw4-weather`);
  const profile=weatherProfile(gs,gp);
  const avgTemp=num(profile?.avg_temp,22);
  const rainChance=clamp(num(profile?.rain_chance,18),0,100);
  const stormChance=clamp(num(profile?.storm_chance,3),0,100);
  let state=explicitWeatherState(gp);

  if(!state){
    const roll=rng.next()*100;
    if(roll<stormChance)state="STORM";
    else if(roll<rainChance)state=rng.next()<0.55?"WETTING":"LIGHT_RAIN";
    else if(String(profile?.wind_profile||"").toLowerCase()==="high"&&rng.next()<0.40)state="WINDY";
    else state=rng.next()<0.35?"CLOUDY":"SUNNY";
  }

  let segments=[{from_lap:1,to_lap:track.laps,state}];
  if(state==="WETTING"){
    const change=Math.max(3,Math.round(track.laps*(0.28+rng.next()*0.28)));
    segments=[
      {from_lap:1,to_lap:Math.max(1,change-1),state:"CLOUDY"},
      {from_lap:change,to_lap:track.laps,state:rng.next()<0.22?"HEAVY_RAIN":"LIGHT_RAIN"},
    ];
  }else if(state==="LIGHT_RAIN"&&rng.next()<0.32){
    const change=Math.max(3,Math.round(track.laps*(0.45+rng.next()*0.28)));
    segments=[
      {from_lap:1,to_lap:Math.max(1,change-1),state:"LIGHT_RAIN"},
      {from_lap:change,to_lap:track.laps,state:"DRYING"},
    ];
  }

  const wetRace=segments.some((s)=>/RAIN|STORM/.test(String(s.state)));
  return {
    source:explicitWeatherState(gp)?"event_state":profile?"weather_profile":"era_default",
    state,
    avg_temp_c:avgTemp,
    rain_chance_pct:rainChance,
    storm_chance_pct:stormChance,
    wind_profile:profile?.wind_profile||"medium",
    wet_race:wetRace,
    segments,
  };
}

function planningWeatherFromForecast(forecast,track,fallbackWeather){
  if(!forecast)return fallbackWeather;
  const predicted=String(forecast?.predicted_state||"SUNNY").toUpperCase();
  const timing=forecast?.timing||{};
  const total=Math.max(1,Number(track?.laps)||1);
  const transitionPct=Number.isFinite(Number(timing?.estimated_transition_pct))
    ?clamp(Number(timing.estimated_transition_pct),0.02,0.98)
    :Number.isFinite(Number(timing?.window_low_pct))&&Number.isFinite(Number(timing?.window_high_pct))
      ?clamp((Number(timing.window_low_pct)+Number(timing.window_high_pct))/2,0.02,0.98)
      :null;
  let segments;

  if(timing?.mode==="rain_arrival"&&transitionPct!=null){
    const change=Math.max(2,Math.min(total,Math.round(total*transitionPct)));
    const wetState=["HEAVY_RAIN","STORM","LIGHT_RAIN"].includes(predicted)?predicted:"LIGHT_RAIN";
    segments=[
      {from_lap:1,to_lap:Math.max(1,change-1),state:"CLOUDY"},
      {from_lap:change,to_lap:total,state:wetState},
    ];
  }else if(timing?.mode==="rain_easing"&&transitionPct!=null){
    const change=Math.max(2,Math.min(total,Math.round(total*transitionPct)));
    const wetState=["HEAVY_RAIN","STORM","LIGHT_RAIN"].includes(predicted)?predicted:"LIGHT_RAIN";
    segments=[
      {from_lap:1,to_lap:Math.max(1,change-1),state:wetState},
      {from_lap:change,to_lap:total,state:"DRYING"},
    ];
  }else{
    segments=[{from_lap:1,to_lap:total,state:predicted}];
  }

  return {
    source:"team_forecast",
    state:segments[0]?.state||predicted,
    predicted_state:predicted,
    // Only use a surface estimate explicitly supplied to this team forecast.
    // The actual race surface is hidden and must never leak through fallbackWeather.
    starting_track_wetness:num(forecast?.starting_track_wetness,NaN),
    avg_temp_c:num(forecast?.air_temp_c,fallbackWeather?.avg_temp_c??22),
    rain_chance_pct:num(forecast?.rain_chance_pct,0),
    confidence_pct:num(forecast?.confidence_pct,0),
    forecast_accuracy:num(forecast?.forecast_accuracy,0),
    forecast_revision:num(forecast?.forecast_revision,0),
    wet_race:segments.some((row)=>/RAIN|STORM|WETTING/.test(String(row?.state||""))),
    segments,
  };
}

function stateAtLap(weather,lap){
  return weather?.segments?.find((s)=>lap>=Number(s.from_lap)&&lap<=Number(s.to_lap))?.state||weather?.state||"SUNNY";
}
function weatherCategory(state){
  if(["HEAVY_RAIN","STORM"].includes(String(state)))return "wet";
  if(["LIGHT_RAIN","WETTING"].includes(String(state)))return "intermediate";
  return "dry";
}
function driverTeamId(gs,driver){
  const did=idOf(driver);
  return raceEntryTeamForDriver(gs?.raceEntryState,did)
    ||String(driver?.team_id??driver?.constructor_id??"");
}
function ratingFor(gs,driver){
  const did=idOf(driver);
  return (gs?.driverRatings||[]).find((r)=>String(r?.driver_id??r?.id??"")===did)||{};
}
function tyreById(options,id){return options.find((row)=>String(row?.tyre_id??row?.id??"")===String(id))||null;}
function tyreId(tyre){return String(tyre?.tyre_id??tyre?.id??"");}
function bestTyreForCategory(options,category,{durable=false,excludeId=null}={}){
  const rows=options.filter((row)=>String(row?.category||"dry")===String(category)&&tyreId(row)!==String(excludeId??""));
  const pool=rows.length?rows:options.filter((row)=>tyreId(row)!==String(excludeId??""));
  if(!pool.length)return null;
  return pool.slice().sort((a,b)=>{
    if(durable)return num(a?.wear_rate,0.02)-num(b?.wear_rate,0.02)||num(b?.grip_index,70)-num(a?.grip_index,70);
    return num(b?.grip_index,70)-num(a?.grip_index,70)||num(a?.wear_rate,0.02)-num(b?.wear_rate,0.02);
  })[0];
}
function defaultStrategy(gs,entry,weather,track,rules){
  const did=String(entry?.driver_id??"");
  const tid=String(entry?.team_id??"");
  const options=tyresForTeam(gs,tid,{year:gs?.activeYear,trackId:track?.track_id});
  // Starting compound follows the surface expected at lights out, not just
  // the label of a rain event that may take several laps to wet the road.
  // The forecast can differ by team; its opening surface estimate is shared
  // only with that team's strategy, not used to reveal future actual weather.
  const openingWetness=num(weather?.starting_track_wetness,NaN);
  const category=Number.isFinite(openingWetness)
    ?openingWetness>=0.72?"wet":openingWetness>=0.22?"intermediate":"dry"
    :weatherCategory(stateAtLap(weather,1));
  const rating=(gs?.driverRatings||[]).find((r)=>String(r?.driver_id??"")===did)||{};
  const tyreMgmt=num(rating?.tire_management,60);
  const intelligence=num(rating?.race_intelligence,60);
  const aggression=num(rating?.aggression??rating?.agression,60);
  const overtaking=num(rating?.overtaking,60);
  const playerTeam=teamId(gs?.team||{});
  const isPlayer=tid===playerTeam;
  // Historical high-wear circuits used to put the *entire* AI grid on the
  // most durable dry tyre (the track-wear >= 55 shortcut). That removes tyre
  // offsets and makes physical passing less dynamic even when the engine
  // correctly uses car, driver and tyre performance.
  //
  // AI choices are deterministic per save/GP/driver. Strong tyre managers and
  // aggressive drivers can accept extra degradation for faster opening laps.
  // Track wear still shifts them toward a durable tyre. The player's initial
  // safe default and their manual tyre choice remain unchanged.
  const softStartChance=clamp(
    0.34+
    (tyreMgmt-60)*0.006+
    (intelligence-60)*0.002+
    (aggression-60)*0.002+
    (overtaking-60)*0.0015-
    (num(track?.tyre_wear,50)-50)*0.0035,
    0.08,
    0.72
  );
  // Legacy live-race saves deliberately retain their established default
  // choices. RW2 is the sole canonical engine receiving the new varied AI
  // strategy; this prevents retroactively changing old save-world pit plans.
  const canonicalWeekend=String(gs?.raceWeekendState?.engine_version??"") === "rw2";
  const compoundChoiceRoll=canonicalWeekend&&!isPlayer&&category==="dry"
    ?rngFor(
      gs,
      `${gs?.activeYear??"season"}-${track?.track_id??track?.trackId??"track"}-${tid}-${did}-ai-start-compound`
    ).next()
    :null;
  const durable=category==="dry"&&(isPlayer||
    (canonicalWeekend?compoundChoiceRoll>=softStartChance:
      track.tyre_wear>=55||tyreMgmt<65));
  const start=bestTyreForCategory(options,category,{durable});
  const alternate=category==="dry"
    ?(rules?.dry_specification_locked?start:bestTyreForCategory(options,"dry",{durable:!durable,excludeId:tyreId(start)}))
    :bestTyreForCategory(options,category,{excludeId:tyreId(start)})||start;

  let pitPlan=rules.default_pit_plan;
  if(rules.mandatory_dry_compounds>1&&category==="dry")pitPlan="one_stop";
  else if(rules.era_id==="classic_non_stop"){
    const startWear=num(start?.wear_rate,0.02);
    pitPlan=startWear>=0.020&&track.tyre_wear>=60?"adaptive":"no_stop";
  }

  let pace="balanced";
  if(!isPlayer){
    if(tyreMgmt>=78&&intelligence>=72)pace="attack";
    else if(tyreMgmt<52)pace="conserve";
    else if(canonicalWeekend&&category==="dry"&&!durable&&aggression>=75)pace="attack";
  }
  const planned=Math.max(2,Math.min(track.laps-2,Math.round(track.laps*0.52)));
  return {
    driver_id:did,
    team_id:tid,
    source:isPlayer?"player_default":"ai",
    start_tyre_id:tyreId(start),
    next_tyre_id:tyreId(alternate||start),
    pace_mode:pace,
    pit_plan:pitPlan,
    planned_stop_lap:pitPlan==="one_stop"?planned:null,
    fuel_plan:rules.refuelling_allowed?"balanced":"not_applicable",
  };
}

export function createRaceStrategyState(gs,{gp={},raceEntryState=gs?.raceEntryState}={}){
  const worldGs=ensureRaceStrategyWorld(gs);
  const rules=raceStrategyRulesForYear(worldGs?.activeYear??gp?.year,worldGs);
  const track=raceTrackProfile(worldGs,gp);
  const weather=buildRaceWeatherSnapshot(worldGs,gp,track);
  const selections={};
  const forecastRevisions={};

  for(const entry of raceEntryState?.entries||[]){
    if(entry?.status&&entry.status!=="confirmed")continue;
    if(!entry?.driver_id)continue;
    const tid=String(entry?.team_id??"");
    const forecast=raceForecastForTeam(worldGs,tid);
    const planningWeather=planningWeatherFromForecast(forecast,track,weather);
    selections[String(entry.driver_id)]=defaultStrategy(worldGs,entry,planningWeather,track,rules);
    if(tid&&forecast)forecastRevisions[tid]=Number(forecast?.forecast_revision||0);
  }
  return {
    gameState:worldGs,
    state:{
      version:1,
      status:"planning",
      rules_snapshot:rules,
      track_snapshot:track,
      // Hidden actual conditions remain authoritative for simulation only.
      weather_snapshot:weather,
      forecast_revisions_used:forecastRevisions,
      selections,
      race_summary:null,
    },
  };
}

export function refreshPlayerRaceStrategyFromForecast(gs){
  const weekend=gs?.raceWeekendState;
  const existing=weekend?.race_strategy;
  if(!weekend||!existing)return gs;
  const track=existing.track_snapshot||raceTrackProfile(gs,{});
  const rules=existing.rules_snapshot||raceStrategyRulesForYear(gs?.activeYear,gs);
  const playerTeam=teamId(gs?.team||{});
  const forecast=raceForecastForTeam(gs,playerTeam);
  if(!forecast)return gs;
  const planningWeather=planningWeatherFromForecast(forecast,track,existing?.weather_snapshot);
  const selections={...(existing.selections||{})};
  for(const entry of gs?.raceEntryState?.entries||[]){
    if(String(entry?.team_id??"")!==playerTeam||!entry?.driver_id)continue;
    selections[String(entry.driver_id)]=defaultStrategy(gs,entry,planningWeather,track,rules);
  }
  return {
    ...gs,
    raceWeekendState:{
      ...weekend,
      race_strategy:{
        ...existing,
        selections,
        forecast_revision_used:Number(forecast?.forecast_revision??weekend?.weekend_weather?.forecast_revision??0),
        forecast_revisions_used:{
          ...(existing?.forecast_revisions_used||{}),
          [playerTeam]:Number(forecast?.forecast_revision??weekend?.weekend_weather?.forecast_revision??0),
        },
      },
    },
  };
}

export function setRaceStrategySelection(gs,{driverId,patch={}}={}){
  const weekend=gs?.raceWeekendState;
  if(!weekend||!["grid_ready","race"].includes(String(weekend.phase))||!driverId)return gs;
  if(Number(weekend?.live_race?.current_lap||0)>0)return gs;
  const existing=weekend?.race_strategy;
  if(!existing)return gs;
  const did=String(driverId);
  const current=existing?.selections?.[did];
  if(!current)return gs;
  const tid=String(current.team_id||"");
  const options=tyresForTeam(gs,tid,{year:gs?.activeYear,trackId:weekend?.track_id});
  const validTyreIds=new Set(options.map(tyreId));
  const rules=existing.rules_snapshot||raceStrategyRulesForYear(gs?.activeYear,gs);
  const track=existing.track_snapshot||raceTrackProfile(gs,{});
  const next={...current};

  if(patch.start_tyre_id&&validTyreIds.has(String(patch.start_tyre_id)))next.start_tyre_id=String(patch.start_tyre_id);
  if(patch.next_tyre_id&&validTyreIds.has(String(patch.next_tyre_id)))next.next_tyre_id=String(patch.next_tyre_id);
  if(rules?.dry_specification_locked){
    const eligible=legalTyresForChosenDrySpecification(options,next.start_tyre_id,true);
    if(!eligible.some(row=>tyreId(row)===next.next_tyre_id)){
      next.next_tyre_id=next.start_tyre_id;
    }
  }
  if(Object.hasOwn(RACE_PACE_MODES,String(patch.pace_mode)))next.pace_mode=String(patch.pace_mode);
  if(Object.hasOwn(PIT_PLANS,String(patch.pit_plan)))next.pit_plan=String(patch.pit_plan);
  if(patch.planned_stop_lap!==undefined){
    const lap=Math.round(num(patch.planned_stop_lap,Math.round(track.laps/2)));
    next.planned_stop_lap=Math.max(2,Math.min(track.laps-2,lap));
  }
  if(rules.mandatory_dry_compounds>1&&weatherCategory(stateAtLap(existing.weather_snapshot,1))==="dry"&&next.pit_plan==="no_stop"){
    next.pit_plan="one_stop";
  }
  if(rules.refuelling_allowed&&["light_start","balanced","heavy_start"].includes(String(patch.fuel_plan))){
    next.fuel_plan=String(patch.fuel_plan);
  }
  if(!rules.refuelling_allowed)next.fuel_plan="not_applicable";

  return {
    ...gs,
    raceWeekendState:{
      ...weekend,
      race_strategy:{
        ...existing,
        selections:{...(existing.selections||{}),[did]:next},
      },
    },
  };
}

function estimateStayOutCost({condition,wearPerLap,remaining,window=6}={}){
  const laps=Math.max(1,Math.min(Number(remaining)||1,Number(window)||6));
  let total=0;
  let projected=clamp(condition,0,100);
  for(let i=0;i<laps;i++){
    total+=tyreConditionEffects(projected).pace_penalty_s;
    projected=clamp(projected-(Number(wearPerLap)||0),0,100);
  }
  return {seconds:Number(total.toFixed(3)),condition_end:Number(projected.toFixed(1)),laps};
}
function effectivePitLoss(track,control,crew){
  const multiplier=control?.type==="SAFETY_CAR"?0.58:control?.type==="VSC"?0.76:control?.type==="RED_FLAG"?0.35:1;
  return num(track?.pit_lane_loss_s,24)*multiplier+num(crew?.avg_time_s,6.8);
}
function tyreWeatherPenalty(tyre,state){
  const want=weatherCategory(state);
  const have=String(tyre?.category||"dry");
  if(want===have)return 0;
  if(want==="dry"&&have==="intermediate")return 2.3;
  if(want==="dry"&&have==="wet")return 4.5;
  if(want==="intermediate"&&have==="dry")return 3.8;
  if(want==="intermediate"&&have==="wet")return 1.3;
  if(want==="wet"&&have==="intermediate")return 2.1;
  if(want==="wet"&&have==="dry")return 8.2;
  return 1.8;
}
export function pitCrewEffectiveProfile(crew={}){
  return sharedPitCrewEffectiveProfile(crew);
}
function pitCrew(gs,tid){
  return pitCrewExecutionProfile(gs?.raceStrategyWorld?.pitCrews?.[String(tid)]||seedPitCrew(gs,tid));
}
function strategyForGridRow(gs,row,strategyState){
  const did=idOf(row?.driver||row);
  const tid=driverTeamId(gs,row?.driver||row);
  const saved=strategyState?.selections?.[did];
  if(saved)return saved;
  return defaultStrategy(gs,{driver_id:did,team_id:tid},strategyState.weather_snapshot,strategyState.track_snapshot,strategyState.rules_snapshot);
}
function choosePitTyre(options,current,strategy,state,reason,targetCategory=null){
  const category=targetCategory||weatherCategory(state);
  // When conditions are no longer dry, every automatic stop must respect the
  // current crossover category. This prevents planned/degradation stops from
  // fitting slicks in heavy rain and correcting themselves one lap later.
  if(reason==="weather"||category!=="dry"){
    return bestTyreForCategory(options,category,{durable:category==="dry",excludeId:tyreId(current)})||current;
  }
  const requested=tyreById(options,strategy.next_tyre_id);
  if(requested&&tyreId(requested)!==tyreId(current))return requested;
  return bestTyreForCategory(options,category,{durable:strategy.pace_mode!=="attack",excludeId:tyreId(current)})||current;
}
function temperatureForLap(tyre,weatherState,avgTemp,pace,stintLap,trackTempOverride=null){
  const optimum=optimalTyreTemperatureC(tyre);
  const dynamicTrackTemp=Number(trackTempOverride);
  const trackTemp=Number.isFinite(dynamicTrackTemp)
    ?dynamicTrackTemp
    :avgTemp+(weatherState==="SUNNY"?12:weatherState==="CLOUDY"?5:/RAIN|STORM/.test(weatherState)?0:7);
  const paceDelta=pace==="attack"?5:pace==="conserve"?-4:0;
  const warmup=Math.min(1,Math.max(0,stintLap/Math.max(1,num(tyre?.warmup_time_s,2.5))));
  const coldLoss=(1-warmup)*18;
  return optimum+(trackTemp-28)*0.28+paceDelta-coldLoss;
}
function raceRiskFromWeather(gs,weather,track){
  let weighted=0,total=0;
  for(const segment of weather?.segments||[]){
    const laps=Math.max(1,Number(segment.to_lap)-Number(segment.from_lap)+1);
    weighted+=weatherStateRisk(gs,segment.state)*laps;
    total+=laps;
  }
  return total?weighted/total:1;
}
function stintRecord(tyre,start,end,condition,tempSum,tempCount){
  return {
    tyre_id:tyreId(tyre),
    supplier:tyre?.supplier||null,
    compound:tyre?.compound_name||tyreId(tyre),
    category:tyre?.category||"dry",
    start_lap:start,
    end_lap:end,
    laps:Math.max(0,end-start+1),
    condition_end:Number(clamp(condition).toFixed(1)),
    avg_temperature_c:Number((tempCount?tempSum/tempCount:optimalTyreTemperatureC(tyre)).toFixed(1)),
  };
}

export function simulateManagedRace(gs,{gp={},grid=[],ratings=gs?.driverRatings||[],roundIndex=0,raceControlPlan=null,honorRetirements=true}={}){
  let working=ensureRaceStrategyWorld(gs);
  let strategyState=working?.raceWeekendState?.race_strategy||null;
  if(!strategyState){
    const built=createRaceStrategyState(working,{gp,raceEntryState:working?.raceEntryState});
    working=built.gameState;
    strategyState=built.state;
    if(working?.raceWeekendState){
      working={...working,raceWeekendState:{...working.raceWeekendState,race_strategy:strategyState}};
    }
  }
  // RW5.3D: direct/fast simulations can consume the same authoritative
  // Race Control world as Live Race without requiring a live_race UI state.
  // This keeps incident -> damage -> repair decisions causal in both paths.
  if(raceControlPlan){
    strategyState={...strategyState,race_control_plan:raceControlPlan};
  }

  const rules=strategyState.rules_snapshot||raceStrategyRulesForYear(working?.activeYear,working);
  const track=strategyState.track_snapshot||raceTrackProfile(working,gp);
  const weather=strategyState.weather_snapshot||buildRaceWeatherSnapshot(working,gp,track);
  const gpId=String(gp?.gp_id??gp?.id??gp?.track_id??`round_${Number(roundIndex)+1}`);
  const userTeam=teamId(working?.team||{});
  const raceRows=[];

  for(const [gridIndex,gridRow] of (grid||[]).entries()){
    const driver=gridRow?.driver||gridRow;
    const did=idOf(driver);
    const tid=driverTeamId(working,driver);
    const rating=(ratings||[]).find((r)=>String(r?.driver_id??r?.id??"")===did)||ratingFor(working,driver);
    const options=tyresForTeam(working,tid);
    let strategy={...strategyForGridRow(working,gridRow,strategyState)};
    const liveCommands=(strategyState?.live_commands?.[did]||[])
      .slice()
      .sort((a,b)=>Number(a?.effective_lap||0)-Number(b?.effective_lap||0));
    const rng=rngFor(working,`${working?.activeYear||"season"}-${gpId}-rw4-race-${did}`);
    let tyre=tyreById(options,strategy.start_tyre_id)||bestTyreForCategory(options,weatherCategory(stateAtLap(weather,1)),{durable:true});
    if(!tyre)continue;

    const basePerf=combinedRacePerformance({gs:working,driver,rating,teamId:tid,wet:weather.wet_race,gp,track});
    const management=clamp(num(rating?.tire_management,60));
    const fatigue=clamp(num(driverCondition(working,did)?.fatigue,0));
    const wearDriverMult=clamp(1+(60-management)*0.004+(Math.max(0,fatigue-50))*0.003,0.74,1.32);
    const trackWearMult=0.62+(track.tyre_wear/100)*0.72;
    const crew=pitCrew(working,tid);
    const strategyDecisionDelta=tid!==userTeam?staffStrategyDecisionDelta(working,tid):0;
    const retirement=honorRetirements
      ?retirementCutoff(strategyState?.race_control_plan,did,track.laps)
      :{incident:null,lap:null,sector:null,completedLaps:track.laps};
    const simulatedLaps=retirement.incident?retirement.completedLaps:track.laps;
    const plannedBase=Math.max(2,Math.min(track.laps-2,Math.round(num(strategy.planned_stop_lap,track.laps*0.52))));
    let plannedLap=plannedBase;
    let plannedReason="planned";
    if(rules.undercut_strength>=0.45&&strategy.pit_plan==="one_stop"){
      if(strategy.pace_mode==="attack"&&rng.chance(clamp(0.42*rules.undercut_strength+strategyDecisionDelta,0.05,0.92))){
        plannedLap=Math.max(2,plannedBase-1); plannedReason="undercut";
      }else if(strategy.pace_mode==="conserve"&&rng.chance(clamp(0.38*rules.undercut_strength+strategyDecisionDelta,0.05,0.88))){
        plannedLap=Math.min(track.laps-2,plannedBase+1); plannedReason="overcut";
      }
    }

    let totalMs=0;
    let bestLapMs=Infinity;
    let condition=100;
    let lowestCondition=100;
    let stintStart=1;
    let stintLap=0;
    let tempSum=0,tempCount=0;
    let hasStopped=false;
    let hasUsedWet=false;
    const usedDry=new Set();
    const stints=[];
    const pits=[];
    const lapTimes=[];
    const tyreStates=[];
    const fuelStopTargets=fuelStopTargetsForRace(rules,strategy.fuel_plan,track.laps);
    let refuelCount=0;
    let activePaceMode=strategy.pace_mode;
    let liveCommandIndex=0;
    let accumulatedFatigueLoad=0;
    let maxTyreRiskMultiplier=1;
    const strategyDecisions=[];
    // Projection-local repairs prevent the AI from repeatedly repairing the
    // same observed damage inside one simulation pass. They never become Save
    // World history until LiveRace materialises the actual pit service.
    const simulatedDamageRepairs=[
      ...(strategyState?.race_control_plan?.damage_repairs||[]).map((repair)=>structuredClone(repair)),
    ];

    for(let lap=1;lap<=track.laps;lap++){
      if(lap>simulatedLaps)break;
      const retiringThisLap=Boolean(retirement.incident&&lap===retirement.lap);
      const commandsThisLap=[];
      while(liveCommandIndex<liveCommands.length&&Number(liveCommands[liveCommandIndex]?.effective_lap||0)<=lap){
        commandsThisLap.push(liveCommands[liveCommandIndex]);
        liveCommandIndex+=1;
      }
      for(const command of commandsThisLap){
        if(command?.type==="pace"&&Object.hasOwn(RACE_PACE_MODES,String(command?.pace_mode))){
          activePaceMode=String(command.pace_mode);
        }
      }

      // D4.5: a tyre fitted during a Red Flag is service work, not a pit stop.
      // It therefore resets the tyre/stint state without adding stationary or
      // pit-lane time and without increasing pit_count.
      for(const command of commandsThisLap.filter((row)=>row?.type==="red_flag_tyre")){
        const replacement=tyreById(options,command?.tyre_id);
        if(!replacement)continue;
        if(lap>stintStart){
          stints.push(stintRecord(tyre,stintStart,lap-1,condition,tempSum,tempCount));
        }
        strategyDecisions.push({
          lap,
          action:"red_flag_tyre_change",
          tyre_from:tyreId(tyre),
          tyre_to:tyreId(replacement),
          red_flag_sequence:Number(command?.red_flag_sequence)||null,
          time_cost_s:0,
        });
        tyre=replacement;
        condition=100;
        stintStart=lap;
        stintLap=0;
        tempSum=0;
        tempCount=0;
      }

      const pace=RACE_PACE_MODES[activePaceMode]||RACE_PACE_MODES.balanced;
      const forcedPit=retiringThisLap?null:commandsThisLap.find((command)=>command?.type==="pit");
      const teamOrder=commandsThisLap.find((command)=>command?.type==="team_order"&&command?.team_order==="yield");
      const teamOrderPenalty=teamOrder?2.4:0;
      if(teamOrder){
        strategyDecisions.push({
          lap,
          action:"team_order",
          order:"yield",
          teammate_id:String(teamOrder.teammate_id||""),
          time_cost_s:teamOrderPenalty,
        });
      }
      const control=raceControlAtLap(strategyState?.race_control_plan,lap);
      const state=stateAtLap(weather,lap);
      const trackWeather=strategyState?.race_control_plan?.weather_timeline?.[Math.max(0,lap-1)]||null;
      const wetness=Number(trackWeather?.track_wetness);
      const wetnessDelta=Number(trackWeather?.wetness_delta)||0;
      const rainIntensity=Number(trackWeather?.rain_intensity)||0;
      const tyreState=Number.isFinite(wetness)
        ?wetness>=0.72?"HEAVY_RAIN":wetness>=0.20?"LIGHT_RAIN":"SUNNY"
        :state;
      const category=weatherCategory(tyreState);
      if(String(tyre?.category||"dry")==="dry")usedDry.add(tyreId(tyre));
      const remaining=track.laps-lap+1;
      const nextFuelTarget=fuelStopTargets[refuelCount]??null;
      const hasFuelTarget=nextFuelTarget!==null&&nextFuelTarget!==undefined&&Number.isFinite(Number(nextFuelTarget));
      const fuelStopDue=rules.refuelling_allowed&&hasFuelTarget&&lap>=Number(nextFuelTarget)&&remaining>1;
      const mismatch=Number.isFinite(wetness)
        ?tyreWeatherPenaltyForWetness(tyre?.category||"dry",wetness)
        :tyreWeatherPenalty(tyre,tyreState);
      const lastPitLap=pits.length?Number(pits.at(-1)?.lap):null;
      const crossover=aiTyreCrossoverDecision({
        driverId:did,
        teamId:tid,
        rating,
        currentCategory:tyre?.category||"dry",
        wetness:Number.isFinite(wetness)?wetness:0,
        wetnessDelta,
        rainIntensity,
        lap,
        totalLaps:track.laps,
        lastPitLap,
      });
      const projectedTemp=temperatureForLap(tyre,state,weather.avg_temp_c,activePaceMode,Math.max(1,stintLap+1),trackWeather?.track_temp_c);
      const projectedOptimum=optimalTyreTemperatureC(tyre);
      const projectedHotWear=projectedTemp>projectedOptimum+8?1+Math.min(0.25,(projectedTemp-projectedOptimum-8)*0.018):1;
      const currentWearPerLap=projectedTyreWearPerLap(tyre,{trackWearMult,pace,wearDriverMult,hotWearMult:projectedHotWear});
      const stayOut=estimateStayOutCost({condition,wearPerLap:currentWearPerLap,remaining,window:Math.min(8,remaining)});
      const pitLossEstimate=effectivePitLoss(track,control,crew);
      const currentEffects=tyreConditionEffects(condition);
      const intelligence=clamp(num(rating?.race_intelligence,60));
      const aggression=clamp(num(rating?.aggression,rating?.agression??50));
      const isAi=tid!==userTeam;
      const criticalTyre=condition<=14&&remaining>2;
      const severeTyre=condition<=24&&remaining>3;
      const projectedCritical=stayOut.condition_end<=12&&remaining>4;
      const neutralised=["SAFETY_CAR","VSC"].includes(control.type);
      const cheapStop=neutralised&&pitLossEstimate<=track.pit_lane_loss_s*0.88+num(crew.avg_time_s,6.8);
      const strategicStopValue=isAi&&strategy.pit_plan!=="no_stop"&&remaining>5&&(
        (condition<48&&stayOut.seconds>Math.max(1.2,pitLossEstimate*0.20))||
        (condition<38&&projectedCritical)||
        (condition<30&&currentEffects.pace_penalty_s>0.9)
      );
      // Once the player has issued a manual tyre call for this driver, that
      // tyre choice remains authoritative. Before any manual call, the normal
      // automatic strategy still operates (important for non-live/autosim races).
      // Weather mismatch always affects lap time and can generate driver feedback.
      const playerTyreAuthority=!isAi&&liveCommands.some((command)=>
        ["pit","red_flag_tyre"].includes(String(command?.type||""))&&
        Number(command?.effective_lap||0)<=lap
      );
      const interactivePlayer=!isAi&&Boolean(working?.raceWeekendState?.live_race);
      let stopReason=null;

      if(lap>1&&!retiringThisLap){
        if(forcedPit&&remaining>1)stopReason="player_call";
        else if((isAi||!interactivePlayer)&&!playerTyreAuthority&&crossover.should_pit&&remaining>2)stopReason="weather";
        else if(isAi&&cheapStop&&!hasStopped&&remaining>7&&condition<78&&rng.chance(clamp(0.50+intelligence*0.004+strategyDecisionDelta,0.05,0.95)))stopReason="neutralisation_window";
        else if(strategy.pit_plan==="one_stop"&&!hasStopped&&lap===plannedLap&&!crossover.cooldown_active)stopReason=plannedReason;
        else if(isAi&&strategicStopValue&&rng.chance(clamp(0.44+intelligence*0.0045+strategyDecisionDelta,0.05,0.95)))stopReason="degradation_value";
        else if(strategy.pit_plan==="adaptive"&&condition<34&&remaining>6)stopReason="degradation";
        else if(criticalTyre||severeTyre&&projectedCritical)stopReason="tyre_safety";
        if(!hasStopped&&rules.mandatory_dry_compounds>1&&!hasUsedWet&&category==="dry"&&lap===plannedLap)stopReason=stopReason||"mandatory_compound";
        if(fuelStopDue)stopReason=stopReason||"fuel";
      }

      const expectedService=Math.max(2,num(crew.avg_time_s,6.8));
      const repairOrdinal=Math.max(0,(lap-1)*3);
      const damageState=forcedPit?.repair_damage_snapshot
        ?structuredClone(forcedPit.repair_damage_snapshot)
        :incidentDamageStateThrough(
          strategyState?.race_control_plan?.incidents||[],
          did,
          repairOrdinal,
          simulatedDamageRepairs
        );
      const plannedRefuel=rules.refuelling_allowed&&(
        forcedPit?.refuel===true||
        hasFuelTarget&&lap>=Number(nextFuelTarget)
      );
      const plannedTyreChange=forcedPit
        ?forcedPit?.tyre_change!==false
        :Boolean(stopReason);
      const fuelDelay=plannedRefuel?(Number(working?.activeYear)<=1983?9:6):0;
      const crewFactor=clamp(expectedService/6.8,0.82,1.20);
      const aiRepair=isAi&&!retiringThisLap&&lap>1&&remaining>1
        ?aiPitRepairDecision({
          year:Number(working?.activeYear)||1980,
          damageState,
          remainingLaps:remaining,
          alreadyStopping:Boolean(stopReason),
          tyreChange:plannedTyreChange,
          tyreServiceS:expectedService,
          refuel:plannedRefuel,
          fuelServiceS:fuelDelay,
          crewFactor,
          pitLaneLossS:Number(track?.pit_lane_loss_s)||24,
          controlType:control.type,
          raceIntelligence:intelligence,
          aggression,
          trackOvertakingDifficulty:Number(track?.overtaking_difficulty)||50,
          position:gridIndex+1,
          fieldSize:(grid||[]).length,
        })
        :null;

      if(!stopReason&&aiRepair?.should_repair)stopReason="damage_repair";

      if(aiRepair?.should_repair){
        strategyDecisions.push({
          lap,
          action:"pit_repair",
          reason:aiRepair.reason,
          repair_components:[...aiRepair.repair_components],
          dedicated_stop:Boolean(aiRepair.dedicated_stop),
          recovered_pace_s_per_lap:Number(aiRepair.recovered_pace_s_per_lap||0),
          projected_damage_loss_s:Number(aiRepair.projected_stay_out_loss_s||0),
          repair_cost_s:Number(aiRepair.effective_pit_cost_s||0),
          incremental_service_s:Number(aiRepair.incremental_service_s||0),
          decision_margin_s:Number(aiRepair.decision_margin_s||0),
          control_type:control.type,
        });
      }

      if(stopReason){
        strategyDecisions.push({
          lap,
          action:"pit",
          reason:stopReason,
          tyre_condition:Number(condition.toFixed(1)),
          estimated_pit_loss_s:Number(pitLossEstimate.toFixed(2)),
          projected_stay_out_loss_s:stayOut.seconds,
          projected_condition:stayOut.condition_end,
          pace_mode:activePaceMode,
          crossover_target:crossover?.target_category||null,
          crossover_threshold:Number.isFinite(Number(crossover?.threshold))?Number(crossover.threshold):null,
          track_wetness:Number.isFinite(wetness)?Number(wetness.toFixed(3)):null,
        });
      }

      if(stopReason){
        const requestedTyreChange=forcedPit
          ?forcedPit?.tyre_change!==false
          :stopReason!=="damage_repair";
        if(requestedTyreChange){
          stints.push(stintRecord(tyre,stintStart,lap-1,condition,tempSum,tempCount));
        }
        const commandedTyre=forcedPit?.tyre_id?tyreById(options,forcedPit.tyre_id):null;
        const nextTyre=!requestedTyreChange
          ?tyre
          :commandedTyre||choosePitTyre(
            options,
            tyre,
            strategy,
            tyreState,
            stopReason,
            stopReason==="weather"?crossover.target_category:null
          );
        const refuel=plannedRefuel;
        const errorChance=clamp(
          num(crew.effective_error_chance,crew.error_rate??0.05),
          0.005,
          0.35
        );
        const error=rng.chance(errorChance);
        const errorDelay=error?3+rng.next()*8:0;
        const executionVariance=num(crew.execution_variance_s,0.5);
        const serviceVariation=(rng.next()+rng.next()-1)*executionVariance;
        const serviceTime=Math.max(2,expectedService+serviceVariation);
        const requestedRepairs=Array.isArray(forcedPit?.repair_components)
          ?forcedPit.repair_components
          :aiRepair?.should_repair
            ?aiRepair.repair_components
            :[];
        const expectedSchedule=buildPitServiceSchedule({
          year:Number(working?.activeYear)||1980,
          tyreChange:requestedTyreChange,
          tyreServiceS:expectedService,
          refuel,
          fuelServiceS:fuelDelay,
          damageState,
          repairComponents:requestedRepairs,
          crewFactor,
        });
        const actualSchedule=buildPitServiceSchedule({
          year:Number(working?.activeYear)||1980,
          tyreChange:requestedTyreChange,
          tyreServiceS:serviceTime,
          refuel,
          fuelServiceS:fuelDelay,
          damageState,
          repairComponents:requestedRepairs,
          crewFactor,
        });
        const expectedStationary=Math.max(0,Number(expectedSchedule.total_stationary_s)||0);
        const stationary=Math.max(0,Number(actualSchedule.total_stationary_s)||0)+errorDelay;
        const pitLaneMultiplier=control.type==="SAFETY_CAR"?0.58:control.type==="VSC"?0.76:control.type==="RED_FLAG"?0.35:1;
        const pitLaneLoss=track.pit_lane_loss_s*pitLaneMultiplier;
        const loss=pitLaneLoss+stationary;
        totalMs+=Math.round(loss*1000);
        pits.push({
          lap,
          reason:stopReason,
          tyre_from:tyreId(tyre),
          tyre_to:tyreId(nextTyre),
          tyre_changed:Boolean(requestedTyreChange),
          stationary_s:Number(stationary.toFixed(2)),
          expected_stationary_s:Number(expectedStationary.toFixed(2)),
          execution_delta_s:Number((stationary-expectedStationary).toFixed(2)),
          crew_error_delay_s:Number(errorDelay.toFixed(2)),
          pit_lane_loss_s:Number(pitLaneLoss.toFixed(2)),
          total_loss_s:Number(loss.toFixed(2)),
          error,
          refuelled:refuel,
          race_control:control.type,
          service:{
            ...actualSchedule,
            expected_total_stationary_s:Number(expectedSchedule.total_stationary_s||0),
            repair_ordinal:repairOrdinal,
          },
        });
        if(refuel)refuelCount+=1;
        if(requestedTyreChange){
          tyre=nextTyre||tyre;
          condition=100;
          stintStart=lap;
          stintLap=0;
          tempSum=0;
          tempCount=0;
        }
        if(actualSchedule?.repair?.repaired_components?.length){
          simulatedDamageRepairs.push({
            type:"damage_repair",
            source:"projected_normal_pit_repair",
            driver_id:did,
            repair_ordinal:repairOrdinal,
            repaired_components:[...actualSchedule.repair.repaired_components],
            effectiveness:{...(actualSchedule.repair.effectiveness||{})},
          });
        }
        // A repair-only visit must not satisfy a planned tyre/refuelling stop.
        if(requestedTyreChange||refuel)hasStopped=true;
      }

      if(String(tyre?.category||"dry")!=="dry")hasUsedWet=true;
      stintLap+=1;
      const tyreTemp=temperatureForLap(tyre,state,weather.avg_temp_c,activePaceMode,stintLap,trackWeather?.track_temp_c);
      tempSum+=tyreTemp; tempCount+=1;
      const optimum=optimalTyreTemperatureC(tyre);
      const tempDelta=Math.abs(tyreTemp-optimum);
      const tempLapPenalty=Math.max(0,tempDelta-6)*0.035;
      const hotWearMult=tyreTemp>optimum+8?1+Math.min(0.25,(tyreTemp-optimum-8)*0.018):1;
      const wearPerLap=projectedTyreWearPerLap(tyre,{trackWearMult,pace,wearDriverMult,hotWearMult});
      const tyreEffects=tyreConditionEffects(condition);
      maxTyreRiskMultiplier=Math.max(maxTyreRiskMultiplier,tyreEffects.risk_multiplier);
      accumulatedFatigueLoad+=num(pace.fatigue_mult,1);
      const grip=num(tyre?.grip_index,75)*tyreEffects.grip_multiplier;
      const gripDelta=(78-grip)*0.040;
      const wearPenalty=tyreEffects.pace_penalty_s;
      const warmupPenalty=stintLap<=2?num(tyre?.warmup_time_s,2.5)*(stintLap===1?0.65:0.24):0;
      const perfPenalty=Math.max(-1.4,(100-basePerf)*0.105);
      const fuelDelta=rules.refuelling_allowed
        ?strategy.fuel_plan==="light_start"&&refuelCount===0
          ?-0.28
          :strategy.fuel_plan==="heavy_start"&&refuelCount===0
            ?0.22
            :0
        :0;
      const gridTraffic=lap===1?(gridIndex)*0.055*(0.75+track.overtaking_difficulty/100):0;
      const controlDelta=control.type==="SAFETY_CAR"?Math.max(12,18-gridIndex*0.30):control.type==="VSC"?7.5:control.type==="RED_FLAG"?26:control.type==="LOCAL_YELLOW"?1.2:0;
      const noise=(rng.next()-0.5)*(control.type==="GREEN"?0.62:0.20);
      const lapSeconds=(track.reference_lap_ms/1000)+perfPenalty+gripDelta+wearPenalty+warmupPenalty+
        (Number.isFinite(wetness)
          ?tyreWeatherPenaltyForWetness(tyre?.category||"dry",wetness)
          :tyreWeatherPenalty(tyre,tyreState))
        +tempLapPenalty+pace.lap_delta_s+fuelDelta+gridTraffic+controlDelta+teamOrderPenalty+noise;
      const lapMs=Math.max(30000,Math.round(lapSeconds*1000));
      lapTimes.push(lapMs);
      totalMs+=lapMs;
      bestLapMs=Math.min(bestLapMs,lapMs);
      condition=clamp(condition-wearPerLap,0,100);
      lowestCondition=Math.min(lowestCondition,condition);
      tyreStates.push({
        lap,
        tyre_id:tyreId(tyre),
        compound:tyre?.compound_name||tyreId(tyre),
        category:tyre?.category||"dry",
        condition:Number(condition.toFixed(1)),
        temperature_c:Number(tyreTemp.toFixed(1)),
        age_laps:stintLap,
        stint_number:stints.length+1,
        stint_start_lap:stintStart,
        weather_state:tyreState,
        track_wetness:Number.isFinite(wetness)?Number(wetness.toFixed(3)):null,
        wetness_delta:Number.isFinite(Number(trackWeather?.wetness_delta))?Number(trackWeather.wetness_delta):null,
        rain_intensity:Number.isFinite(Number(trackWeather?.rain_intensity))?Number(trackWeather.rain_intensity):null,
        track_temp_c:Number.isFinite(Number(trackWeather?.track_temp_c))?Number(trackWeather.track_temp_c):null,
        air_temp_c:Number.isFinite(Number(trackWeather?.air_temp_c))?Number(trackWeather.air_temp_c):null,
        visibility_index:Number.isFinite(Number(trackWeather?.visibility_index))?Number(trackWeather.visibility_index):null,
        spray_index:Number.isFinite(Number(trackWeather?.spray_index))?Number(trackWeather.spray_index):null,
        standing_water_index:Number.isFinite(Number(trackWeather?.standing_water_index))?Number(trackWeather.standing_water_index):null,
        standing_water_band:trackWeather?.standing_water_band||null,
        raceability_index:Number.isFinite(Number(trackWeather?.raceability_index))?Number(trackWeather.raceability_index):null,
        raceability_band:trackWeather?.raceability_band||null,
        pace_mode:activePaceMode,
        weather_penalty_s:Number((Number.isFinite(wetness)
          ?tyreWeatherPenaltyForWetness(tyre?.category||"dry",wetness)
          :tyreWeatherPenalty(tyre,tyreState)).toFixed(2)),
        crossover_target:crossover?.target_category||null,
        crossover_threshold:Number.isFinite(Number(crossover?.threshold))?Number(crossover.threshold):null,
      });
    }

    if(simulatedLaps>=stintStart){
      stints.push(stintRecord(tyre,stintStart,simulatedLaps,condition,tempSum,tempCount));
    }
    const weatherRisk=raceRiskFromWeather(working,weather,track);
    const finalPace=RACE_PACE_MODES[activePaceMode]||RACE_PACE_MODES.balanced;
    const incidentRisk=clamp(weatherRisk*finalPace.risk_mult*maxTyreRiskMultiplier,0.7,4);
    const mechanicalRisk=clamp(finalPace.risk_mult*(strategy.fuel_plan==="light_start"?1.025:1),0.8,1.3);
    const participation=track.laps?simulatedLaps/track.laps:0;
    const averageFatigueMult=track.laps?accumulatedFatigueLoad/track.laps:0;
    const raceFatigueGain=Number((16*averageFatigueMult+(weather.wet_race?3*participation:0)).toFixed(2));

    raceRows.push({
      pos:0,
      driver,
      team_id:tid,
      performance:basePerf,
      total_time_ms:totalMs,
      gap_to_winner_ms:0,
      gap_to_previous_ms:0,
      best_lap_ms:Number.isFinite(bestLapMs)?bestLapMs:null,
      fastest_lap:false,
      race_laps:track.laps,
      projected_laps_completed:simulatedLaps,
      projected_retirement:retirement.incident?{
        lap:retirement.lap,
        sector:retirement.sector,
        reason:retirement.incident?.reason||"Incident",
        kind:retirement.incident?.kind||null,
      }:null,
      pit_stops:pits,
      stints,
      tyre_supplier:tyre?.supplier||working?.raceStrategyWorld?.teamSuppliers?.[tid]||null,
      start_tyre_id:strategy.start_tyre_id,
      finish_tyre_id:tyreId(tyre),
      tyre_condition_finish:Number(condition.toFixed(1)),
      lowest_tyre_condition:Number(lowestCondition.toFixed(1)),
      incident_risk_multiplier:Number(incidentRisk.toFixed(3)),
      mechanical_risk_multiplier:Number(mechanicalRisk.toFixed(3)),
      race_fatigue_gain:raceFatigueGain,
      tyre_risk_multiplier:Number(maxTyreRiskMultiplier.toFixed(3)),
      strategy_decisions:strategyDecisions,
      lap_times_ms:lapTimes.slice(),
      tyre_state_by_lap:tyreStates.slice(),
      strategy_summary:{
        source:tid===userTeam?"player":"ai",
        pace_mode:activePaceMode,
        starting_pace_mode:strategy.pace_mode,
        live_command_count:liveCommands.length,
        pit_plan:strategy.pit_plan,
        fuel_plan:strategy.fuel_plan,
        pit_count:pits.length,
        pit_laps:pits.map((p)=>p.lap),
        used_tyres:stints.map((s)=>s.compound),
        used_dry_compounds:[...usedDry],
        refuelled:refuelCount>0,
        refuel_count:refuelCount,
        fuel_stop_targets:fuelStopTargets.slice(),
        fuel_stop_laps:pits.filter((pit)=>pit.refuelled).map((pit)=>pit.lap),
        race_fatigue_gain:raceFatigueGain,
        projected_laps_completed:simulatedLaps,
        projected_retirement:retirement.incident?{
          lap:retirement.lap,
          sector:retirement.sector,
          reason:retirement.incident?.reason||"Incident",
          kind:retirement.incident?.kind||null,
        }:null,
        lowest_tyre_condition:Number(lowestCondition.toFixed(1)),
        strategy_decisions:strategyDecisions,
      },
    });
  }

  const trafficAdjustedRows=applyPitTrafficModel(raceRows,{
    year:Number(working?.activeYear)||1980,
    pitCrews:working?.raceStrategyWorld?.pitCrews||{},
  });
  raceRows.length=0;
  raceRows.push(...trafficAdjustedRows);

  raceRows.sort((a,b)=>Number(a.total_time_ms)-Number(b.total_time_ms)||String(idOf(a.driver)).localeCompare(String(idOf(b.driver))));
  let previousGap=0;
  const winner=Number(raceRows[0]?.total_time_ms||0);
  for(let i=0;i<raceRows.length;i++){
    const row=raceRows[i];
    const gap=Math.max(0,Number(row.total_time_ms)-winner);
    row.pos=i+1;
    row.gap_to_winner_ms=gap;
    row.gap_to_previous_ms=i===0?0:Math.max(0,gap-previousGap);
    previousGap=gap;
  }
  if(raceRows.length){
    const eligible=raceRows
      .map((row,index)=>({index,time:Number(row?.best_lap_ms)}))
      .filter((item)=>Number.isFinite(item.time)&&item.time>0)
      .sort((a,b)=>a.time-b.time||a.index-b.index);
    if(eligible.length)raceRows[eligible[0].index].fastest_lap=true;
  }

  return {
    gameState:working,
    race:raceRows,
    weather,
    track,
    rules,
    strategyState,
    summary:{
      rules,
      weather,
      track,
      strategies:Object.fromEntries(raceRows.map((row)=>[idOf(row.driver),row.strategy_summary])),
      race_control:strategyState?.race_control_plan||null,
    },
  };
}
