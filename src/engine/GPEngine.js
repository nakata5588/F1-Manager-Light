// src/engine/GPEngine.js
import { driverCondition } from "../domain/driverRating.js";
import { applyDriverMentalState, raceMentalStateChange } from "../domain/driverMentalState.js";
import { combinedQualifyingPerformance, combinedRacePerformance } from "../domain/driverPerformance.js";
import { getSaveSeed, rngFor } from "../core/random.js";
import { buildRaceEntryState, raceEntryDriverIds, raceEntryTeamForDriver } from "../domain/raceEntry.js";
import { applyRaceHealthOutcomes } from "./InjuryEngine.js";
import { ensureTemporaryReplacements } from "./ReplacementEngine.js";
import { activeDriverContracts, currentDriverTeamId } from "../domain/driverContracts.js";
import { preferLiveRows } from "../domain/liveContracts.js";
import { carReliabilityProfile, selectMechanicalFailureReason } from "../domain/carReliability.js";
import { applyRaceComponentWear } from "../domain/componentWear.js";
import { simulateManagedRace } from "./RaceStrategyEngine.js";
import { accidentConditionalRetirementChance, accidentIncidentChance, accidentRetirementChance, createRaceControlPlan, incidentForDriver, mechanicalRetirementChance } from "./RaceControlEngine.js";
import { sessionWeatherIsWet, sessionWeatherPerformanceMultiplier, weekendWeatherSession } from "./WeekendWeatherEngine.js";
import { applyRacePerformanceEvaluation, driverPerformanceEntries } from "../domain/driverForm.js";
import { applyRaceReputation } from "../domain/driverReputation.js";
import { applyRaceTeamMorale } from "../domain/teamMorale.js";
import { applyRaceTeamReputation } from "../domain/teamReputation.js";
import { applyFinanceTransaction } from "../domain/teamFinance.js";
import { applyAIRaceComponentWear } from "./AITechnicalEngine.js";
import { applyRaceTeammateDynamics } from "../domain/driverTeammateDynamics.js";
import { applyRaceDriverRivalries } from "../domain/driverRivalries.js";
import { applyRaceRelationshipConsequences } from "../domain/driverRelationshipConsequences.js";
import { damageFromIncident, damagePenaltyMsThroughOrdinal, incidentDamageStateThrough } from "./CarDamageEngine.js";
import { normalPitRepairRecord } from "./PitServiceEngine.js";
import { championshipRuleForYear, countChampionshipPoints, racePointsForResult } from "../domain/championshipRules.js";
import { materializeOfficialRaceRows } from "./RaceFinalizationEngine.js";
import {
  QUALIFYING_MODEL_VERSION,
  simulateCanonicalQualifying,
} from "../race2/core/QualifyingSimulation.js";


function championshipPointsWithStandingCarry({
  previousPoints=0,
  priorEvents=[],
  nextEvents=[],
  countingRule,
}={}){
  const priorComputed=countChampionshipPoints(priorEvents,countingRule);
  const nextComputed=countChampionshipPoints(nextEvents,countingRule);
  // Save World standings remain authoritative when older detailed result rows
  // are unavailable (legacy/incomplete saves). Carry only the unexplained
  // standings delta; when result history is complete this delta is zero, so
  // historical best-N/split-season counting remains exact.
  const carriedDelta=(Number(previousPoints)||0)-priorComputed;
  return Number((nextComputed+carriedDelta).toFixed(3));
}

const unwrap = (value) => {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (value.result !== undefined && value.result !== null && value.result !== "") return value.result;
    if (value.value !== undefined && value.value !== null && value.value !== "") return value.value;
  }
  return value;
};

const pick = (obj, keys, fb = undefined) => {
  for (const k of keys) {
    const v = unwrap(obj ? obj[k] : undefined);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return fb;
};
function ratingFor(ratings,driver){
  return (ratings||[]).find((r)=>String(r?.driver_id??r?.id??"")===String(driver?.driver_id??driver?.id??""))||{};
}
function isWetGP(gp){
  const raw=String(
    gp?.weather ?? gp?.conditions ?? gp?.condition ?? gp?.forecast ?? ""
  ).toLowerCase();
  return /wet|rain|storm|shower/.test(raw);
}

const clampISO = (iso) => String(iso || "").slice(0, 10);
const getTeamId = (t) => String(pick(t, ["team_id","id","name","team_name","short_name"], JSON.stringify(t)));

function raceResultIdentity(gs,roundIndex,gp){
  const year=Number(gs?.activeYear)||Number(gp?.year)||null;
  const round=Number(roundIndex)+1;
  const gpId=gp?.gp_id||gp?.id||gp?.track_id||`round_${round}`;
  return {
    year,
    round,
    gpId,
    resultKey:`${year ?? "season"}_${round}_${gpId}`,
  };
}

function getActivePointsTable(gs) {
  const rec = gs?.pointsSystem;
  if (Array.isArray(rec?.table) && rec.table.length) return rec.table.map(Number);
  if (rec?.table && typeof rec.table === "object") {
    return Object.keys(rec.table)
      .sort((a, b) => Number(a) - Number(b))
      .map((k) => Number(rec.table[k]) || 0);
  }
  if (Array.isArray(rec?.places_csv)) return rec.places_csv.map(Number).filter(Number.isFinite);
  if (rec?.places_csv != null) {
    const out = String(rec.places_csv).split(",").map((s) => Number(s.trim())).filter(Number.isFinite);
    if (out.length) return out;
  }
  return [9,6,4,3,2,1];
}

function findDriverFinishPos(raceArr, driverId) {
  const row = raceArr.find(r => String(r.driver?.driver_id) === String(driverId));
  return row ? rPos(row) : null;
}

function rPos(row) {
  return row?.pos ?? row?.position ?? null;
}

function resolveDriverTeamId(gs, driver) {
  const driverId = pick(driver || {}, ["driver_id", "id"], null);
  if (driverId == null || driverId === "") return null;

  const entryTeamId = raceEntryTeamForDriver(gs?.raceEntryState, driverId);
  if (entryTeamId) return entryTeamId;

  const liveTeamId = currentDriverTeamId(gs, driverId);
  if (liveTeamId) return liveTeamId;

  const explicit = pick(driver || {}, ["team_id", "constructor_id", "team"], null);
  return explicit == null || explicit === "" ? null : String(explicit);
}

function facilityLevel(gs, teamId, key) {
  if (!teamId) return 5;
  const aliases = key === "manufacturing_level" ? ["manufacturing_level","manufacturing_leve"] : [key];
  const override = aliases.map((alias)=>gs?.hq?.facilityLevels?.[alias]).find((value)=>value != null && value !== "");
  if (override != null && override !== "") return Number(override) || 0;
  const year = Number(gs?.activeYear);
  const row = (gs?.facilities || gs?.dbFacilities || []).find((r) => {
    const tid = String(pick(r, ["team_id","team"], ""));
    const ry = Number(pick(r, ["year","season_year"], year));
    return tid === String(teamId) && (!Number.isFinite(year) || !Number.isFinite(ry) || ry === year);
  });
  const value = pick(row || {}, aliases, 5);
  return value == null || value === "" ? 5 : Number(value) || 0;
}

function raceOperationsBonus(gs, driver) {
  const teamId = resolveDriverTeamId(gs, driver);
  const pitLevel = facilityLevel(gs, teamId, "pitcrew_training_level");
  return (pitLevel - 5) * 0.12;
}

function clamp(n,min,max){ return Math.max(min,Math.min(max,Number(n)||0)); }

function accidentModelForYear(gs) {
  const year=Number(gs?.activeYear);
  const src=gs?.accidentModel ?? gs?.dbAccidentModel ?? [];
  const arr=Array.isArray(src)?src:Object.values(src||{});
  const exact=arr.find((r)=>Number(pick(r,["year","season_year"],NaN))===year);
  if(exact)return exact;
  const historical=arr
    .filter((r)=>Number(pick(r,["year","season_year"],NaN))<=year)
    .sort((a,b)=>Number(pick(b,["year"],0))-Number(pick(a,["year"],0)));
  return historical[0]||{};
}

function incidentSeverity(rng, reason) {
  const collisionBias=String(reason||"").toLowerCase()==="collision"?0.06:0;
  const score=clamp(0.05+rng.next()*0.90+collisionBias,0.05,1);
  let label="low";
  if(score>=0.96)label="critical";
  else if(score>=0.82)label="high";
  else if(score>=0.55)label="medium";
  return { label, score:Number(score.toFixed(3)) };
}

export function raceAccidentChance(gs,rating,driverId){
  const model=accidentModelForYear(gs);
  const year=Number(gs?.activeYear);
  const damageProb=clamp(Number(pick(model,["damage_DNF_prob","damage_dnf_prob"],0.10)),0.04,0.25);
  const crashLik=clamp(Number(pick(rating||{},["crash_likelihood"],35))/100,0.05,0.95);
  const fatigue=Number(driverCondition(gs,driverId)?.fatigue ?? 0);
  const fatigueRisk=Math.max(0,fatigue-35)*0.0007;

  // 1980 is intentionally calibrated as a much more dangerous era for gameplay:
  // a neutral driver starts at a 15% Accident/Collision DNF chance per GP.
  // Driver crash tendency and extreme fatigue can move that risk around the baseline.
  if(year===1980){
    const crashAdjustment=(crashLik-0.35)*0.10;
    return clamp(0.15+crashAdjustment+fatigueRisk,0.08,0.30);
  }

  return clamp(0.012+crashLik*damageProb*0.32+fatigueRisk,0.01,0.16);
}

function projectedPitRepairRecords(row,driverId){
  return (row?.pit_stops||[])
    .map((stop,index)=>{
      const record=normalPitRepairRecord({
        driverId,
        teamId:row?.team_id,
        service:stop?.service,
        lap:stop?.lap,
        sector:3,
        stopKey:`autosim:${driverId}:${Number(stop?.lap)||0}:${index}`,
        source:"autosim_projected_pit_repair",
      });
      if(!record)return null;
      const projectedOrdinal=Number(stop?.service?.repair_ordinal);
      return Number.isFinite(projectedOrdinal)
        ?{...record,repair_ordinal:projectedOrdinal}
        :record;
    })
    .filter(Boolean);
}

function applyRetirements(gs, timedRace, ratings, roundIndex, rng, raceControlPlan=null) {
  const finishers=[];
  const retirees=[];
  const livePlan=raceControlPlan||gs?.raceWeekendState?.race_strategy?.race_control_plan||null;

  for(const row of timedRace){
    const driverId=String(row?.driver?.driver_id??row?.driver_id??"");
    const plannedIncidents=(livePlan?.incidents||[])
      .filter((incident)=>String(incident?.driver_id??"")===driverId)
      .slice()
      .sort((a,b)=>Number(a?.lap||0)-Number(b?.lap||0));
    const plannedIncident=incidentForDriver(livePlan,driverId);
    if(plannedIncident){
      const raceLaps=Math.max(1,Number(row?.race_laps)||60);
      const incidentLap=Math.max(1,Math.min(raceLaps,Number(plannedIncident.lap)||1));
      const incidentSector=Math.max(1,Math.min(3,Number(plannedIncident?.sector)||1));
      const completedLaps=Math.max(0,incidentSector>=3?incidentLap:incidentLap-1);
      retirees.push({
        ...row,
        status:"DNF",
        retired:true,
        retirement_reason:plannedIncident.reason||"Incident",
        incident_kind:plannedIncident.kind??null,
        incident_reason:plannedIncident.reason??null,
        incident_severity:plannedIncident.severity??null,
        incident_severity_score:plannedIncident.severity_score??null,
        incident_with_driver_id:plannedIncident.other_driver_id??null,
        reliability_pct:plannedIncident.reliability_pct??null,
        reliability_source:plannedIncident.reliability_source??null,
        laps_completed:completedLaps,
        incident_lap:incidentLap,
        incident_sector:incidentSector,
        total_time_ms:null,
        gap_to_winner_ms:null,
        gap_to_previous_ms:null,
      });
      continue;
    }
    if(livePlan){
      const damageIncidents=plannedIncidents.filter((incident)=>incident?.retirement===false&&incident?.damage);
      const raceLaps=Math.max(1,Number(row?.race_laps)||60);
      const repairs=projectedPitRepairRecords(row,driverId);
      const raceEndOrdinal=raceLaps*3;
      const damageState=incidentDamageStateThrough(
        livePlan?.incidents||[],
        driverId,
        raceEndOrdinal,
        repairs
      );
      const damageLossMs=damagePenaltyMsThroughOrdinal(
        livePlan?.incidents||[],
        driverId,
        raceEndOrdinal,
        repairs
      );
      const incidentLossMs=damageIncidents.reduce(
        (sum,incident)=>sum+Math.max(0,Number(incident?.time_loss_s)||0)*1000,
        0
      );
      const latestDamageIncident=damageIncidents.at(-1)||null;
      finishers.push({
        ...row,
        status:"Finished",
        retired:false,
        retirement_reason:null,
        incident_kind:latestDamageIncident?.kind??null,
        incident_reason:latestDamageIncident?.reason??null,
        incident_lap:latestDamageIncident?.lap??null,
        incident_severity:latestDamageIncident?.severity??null,
        incident_severity_score:latestDamageIncident?.severity_score??null,
        incident_with_driver_id:latestDamageIncident?.other_driver_id??null,
        damage_state:damageState?.damaged_components?.length?damageState:null,
        damage_severity:damageState?.damaged_components?.length?damageState.severity:"none",
        damage_pace_loss_s_per_lap:damageState?.damaged_components?.length
          ?Number(damageState.pace_loss_s_per_lap||0)
          :0,
        damaged_components:damageState?.damaged_components||[],
        total_time_ms:Number.isFinite(Number(row?.total_time_ms))
          ?Number(row.total_time_ms)+damageLossMs+incidentLossMs
          :row?.total_time_ms,
      });
      continue;
    }
    const driver=row.driver||{};
    // Direct/non-live resolution consumes the exact same retirement
    // probabilities as Live Race Control.
    const mechanicalChance=mechanicalRetirementChance(gs,row);
    const accidentTarget=accidentRetirementChance(gs,row);
    const accidentChance=accidentIncidentChance(gs,row);
    const accidentConditional=accidentConditionalRetirementChance(gs,row);
    const roll=rng.next();

    let reason=null;
    if(roll<mechanicalChance) {
      const profile=carReliabilityProfile(gs,resolveDriverTeamId(gs,driver),driver?.driver_id);
      reason=selectMechanicalFailureReason(profile,rng.next()).reason;
    } else if(roll<mechanicalChance+accidentChance) {
      reason=rng.next()<0.72?"Accident":"Collision";
    }

    if(!reason){
      finishers.push({...row,status:"Finished",retired:false,retirement_reason:null});
      continue;
    }

    const progress=0.12+rng.next()*0.80;
    const raceLaps=Math.max(1,Number(row?.race_laps)||60);
    const lapsCompleted=Math.max(1,Math.min(raceLaps-1,Math.floor(raceLaps*progress)));
    const incident=/accident|collision/i.test(reason)?incidentSeverity(rng,reason):null;
    const reliability=/accident|collision/i.test(reason)
      ?null
      :carReliabilityProfile(gs,resolveDriverTeamId(gs,driver),driver?.driver_id);
    const crashDamage=incident
      ?damageFromIncident({
        kind:String(reason).toLowerCase(),
        severityScore:incident.score,
        componentRolls:Array.from({length:6},()=>rng.next()),
        impactRoll:rng.next(),
        retirementRoll:rng.next(),
        retirementProbabilityOverride:accidentConditional,
      })
      :null;

    if(incident&&crashDamage&&!crashDamage.retirement_required){
      const remainingLaps=Math.max(0,raceLaps-lapsCompleted);
      const damageLossMs=remainingLaps*1000*Math.max(0,Number(crashDamage.pace_loss_s_per_lap)||0);
      finishers.push({
        ...row,
        status:"Finished",
        retired:false,
        retirement_reason:null,
        incident_kind:String(reason).toLowerCase(),
        incident_reason:reason,
        incident_severity:incident.label,
        incident_severity_score:incident.score,
        incident_lap:lapsCompleted,
        accident_target_dnf_chance:Number(accidentTarget.toFixed(4)),
        accident_incident_chance:Number(accidentChance.toFixed(4)),
        accident_conditional_dnf_chance:Number(accidentConditional.toFixed(4)),
        damage_state:crashDamage,
        damage_severity:crashDamage.severity,
        damaged_components:crashDamage.damaged_components,
        total_time_ms:Number.isFinite(Number(row?.total_time_ms))
          ?Number(row.total_time_ms)+damageLossMs
          :row?.total_time_ms,
      });
      continue;
    }

    retirees.push({
      ...row,
      status:"DNF",
      retired:true,
      retirement_reason:reason,
      incident_kind:incident?String(reason).toLowerCase():null,
      incident_reason:incident?reason:null,
      incident_severity:incident?.label??null,
      incident_severity_score:incident?.score??null,
      accident_target_dnf_chance:incident?Number(accidentTarget.toFixed(4)):null,
      accident_incident_chance:incident?Number(accidentChance.toFixed(4)):null,
      accident_conditional_dnf_chance:incident?Number(accidentConditional.toFixed(4)):null,
      damage_state:crashDamage,
      damage_severity:crashDamage?.severity??null,
      damaged_components:crashDamage?.damaged_components||[],
      reliability_pct:reliability?.reliability_pct??null,
      reliability_source:reliability?.source??null,
      laps_completed:lapsCompleted,
      incident_lap:lapsCompleted,
      total_time_ms:null,
      gap_to_winner_ms:null,
      gap_to_previous_ms:null,
    });
  }

  finishers.sort((a,b)=>
    Number(a?.total_time_ms??Infinity)-Number(b?.total_time_ms??Infinity)
    ||Number(a?.pos??999)-Number(b?.pos??999)
  );
  const winnerTime=Number(finishers[0]?.total_time_ms);
  let previousTime=winnerTime;
  const positionedFinishers=finishers.map((row,index)=>{
    const total=Number(row?.total_time_ms);
    const gapToWinner=Number.isFinite(total)&&Number.isFinite(winnerTime)?Math.max(0,total-winnerTime):row?.gap_to_winner_ms;
    const gapToPrevious=index===0
      ?0
      :Number.isFinite(total)&&Number.isFinite(previousTime)
        ?Math.max(0,total-previousTime)
        :row?.gap_to_previous_ms;
    if(Number.isFinite(total))previousTime=total;
    return {
      ...row,
      pos:index+1,
      gap_to_winner_ms:gapToWinner,
      gap_to_previous_ms:gapToPrevious,
    };
  });
  retirees.sort((a,b)=>
    Number(b.laps_completed||0)-Number(a.laps_completed||0)
    ||Number(b.incident_lap||0)-Number(a.incident_lap||0)
    ||Number(b.incident_sector||0)-Number(a.incident_sector||0)
  );
  return [
    ...positionedFinishers,
    ...retirees.map((row,index)=>({...row,pos:positionedFinishers.length+index+1})),
  ];
}

function buildRaceTiming(race, ratings, roundIndex, gs, rng) {
  if (!race.length) return race;

  // Synthetic simulation timing. The engine does not yet simulate individual laps,
  // so keep these values as race-output baselines rather than historical facts.
  const winnerTimeMs = Math.round((5100 + (roundIndex % 7) * 35 + rng.next() * 420) * 1000);
  let gapToWinnerMs = 0;
  let previousGapToWinnerMs = 0;

  const timed = race.map((row, index) => {
    const pace = Number(row.performance ?? combinedRacePerformance({
      gs,
      driver:row.driver,
      rating:ratingFor(ratings,row.driver),
      teamId:resolveDriverTeamId(gs,row.driver),
      wet:false,
    }));
    if (index > 0) {
      const stepSeconds = 0.65 + rng.next() * 4.8 + Math.max(0, 90 - pace) * 0.035;
      gapToWinnerMs += Math.round(stepSeconds * 1000);
    }
    const gapToPreviousMs = index === 0 ? 0 : Math.max(0, gapToWinnerMs - previousGapToWinnerMs);
    previousGapToWinnerMs = gapToWinnerMs;

    const bestLapMs = Math.round((72.5 + Math.max(0, 100 - pace) * 0.13 + rng.next() * 1.8) * 1000);
    return {
      ...row,
      total_time_ms: winnerTimeMs + gapToWinnerMs,
      gap_to_winner_ms: gapToWinnerMs,
      gap_to_previous_ms: gapToPreviousMs,
      best_lap_ms: bestLapMs,
      fastest_lap: false,
    };
  });

  const fastest = timed.reduce((best, row, index, arr) =>
    row.best_lap_ms < arr[best].best_lap_ms ? index : best, 0);
  timed[fastest] = { ...timed[fastest], fastest_lap: true };
  return timed;
}

function sponsorObjectiveInfo(sp) {
  const raw = String(pick(sp, ["objective_type"], "") || "").toLowerCase().replace(/\s+/g, "_");
  const penalties = String(pick(sp, ["penalties"], "") || "").toLowerCase();
  let type = raw;
  let target = Number(pick(sp, ["objective_target","target_value"], NaN));

  if (!type || type === "performance") {
    if (/no wins?|win/.test(penalties)) { type = "wins"; target = Number.isFinite(target) ? target : 1; }
    else if (/no podium|podium/.test(penalties)) { type = "podiums"; target = Number.isFinite(target) ? target : 1; }
    else if (/outside top\s*5/.test(penalties)) { type = "constructor_position"; target = 5; }
    else if (/outside top\s*6/.test(penalties)) { type = "constructor_position"; target = 6; }
    else if (/no points?|points?/.test(penalties)) { type = "points"; target = Number.isFinite(target) ? target : 1; }
    else { type = "points"; target = Number.isFinite(target) ? target : 5; }
  }
  if (type === "top_6" || type === "top6") { type = "constructor_position"; target = 6; }
  if (type === "top_10" || type === "top10") { type = "constructor_position"; target = 10; }
  if (type === "wins") target = Number.isFinite(target) ? target : 1;
  if (type === "podiums") target = Number.isFinite(target) ? target : 2;
  if (type === "points") target = Number.isFinite(target) ? target : 10;
  if (type === "qualifying") target = Number.isFinite(target) ? target : 3;
  if (type === "branding") target = 1;
  return { type: type || "branding", target: Math.max(1, Number(target || 1)) };
}

function teamSeasonSponsorMetrics(gs, teamId) {
  const year = Number(gs?.activeYear);
  const events = (Array.isArray(gs?.results) ? gs.results : []).filter((r) => Number(r?.year) === year);
  let wins = 0, podiums = 0, points = 0, qualifying = 0;
  for (const event of events) {
    const rows = event?.classification || [];
    for (const row of rows) {
      if (String(row?.team_id || "") !== String(teamId)) continue;
      const p = Number(row?.position);
      points += Number(row?.points || 0);
      if (p === 1) wins += 1;
      if (p >= 1 && p <= 3) podiums += 1;
    }
    const qual = event?.qualifying || [];
    if (qual.some((row) => String(row?.team_id || "") === String(teamId) && Number(row?.position) <= 10)) {
      qualifying += 1;
    }
  }

  const constructorRow = (gs?.standings?.teams || []).find((r) =>
    String(r?.team_id ?? r?.constructor_id ?? "") === String(teamId)
  );
  return {
    races: events.length,
    totalRaces: Math.max(1, (gs?.calendar || []).length || events.length || 1),
    wins,
    podiums,
    points,
    qualifying,
    constructorPosition: Number(constructorRow?.position || 0) || null,
  };
}

function updateSponsorRelationships(next) {
  const year = Number(next?.activeYear);
  const teamId = getTeamId(next?.team || {});
  if (!teamId) return next;

  const source = Array.isArray(next?.sponsorsContracts) ? next.sponsorsContracts : [];
  if (!source.length) return next;

  const metrics = teamSeasonSponsorMetrics(next, teamId);
  const seasonFraction = Math.max(1 / metrics.totalRaces, metrics.races / metrics.totalRaces);
  let relationshipDeltaTotal = 0;
  let relationshipCount = 0;
  const sponsorMessages = [];

  const updated = source.map((sp) => {
    const tid = String(pick(sp, ["team_id","team","constructor"], ""));
    if (tid !== String(teamId)) return sp;

    const start = Number(pick(sp, ["start_year","year","season_year"], year));
    const end = Number(pick(sp, ["end_year","until_year"], year));
    if (year < start || year > end) return sp;

    const status = String(pick(sp, ["status"], "active")).toLowerCase();
    if (["terminated","expired"].includes(status)) return sp;

    const objective = sponsorObjectiveInfo(sp);
    const oldSatisfaction = Math.max(0, Math.min(100, Number(pick(sp, ["satisfaction"], 70)) || 70));
    let delta = 0;
    let note = "";

    if (objective.type === "constructor_position") {
      const pos = metrics.constructorPosition;
      if (!pos) {
        delta = 0;
        note = "Awaiting championship position.";
      } else if (pos <= objective.target) {
        delta = 4;
        note = `On target: Constructors P${pos} (target P${objective.target}).`;
      } else {
        const gap = pos - objective.target;
        delta = -Math.min(7, 2 + gap);
        note = `Below target: Constructors P${pos} (target P${objective.target}).`;
      }
    } else if (objective.type === "branding") {
      delta = 1;
      note = "Branding commitments maintained.";
    } else {
      const actual = Number(metrics[objective.type] || 0);
      const expected = objective.target * seasonFraction;
      if (actual >= objective.target) {
        delta = 6;
        note = `Season objective already achieved (${actual}/${objective.target}).`;
      } else if (actual + 0.001 >= expected) {
        delta = 3;
        note = `On pace for objective (${actual}/${objective.target}).`;
      } else {
        const severity = expected > 0 ? Math.min(6, Math.max(2, Math.ceil((expected - actual) * 2))) : 2;
        delta = -severity;
        note = `Behind objective pace (${actual}/${objective.target}; expected ${expected.toFixed(1)} by now).`;
      }
    }

    const satisfaction = Math.max(0, Math.min(100, oldSatisfaction + delta));
    relationshipDeltaTotal += delta;
    relationshipCount += 1;

    const broken = metrics.races >= 3 && satisfaction <= 20;
    if (broken) {
      const sponsorName = pick(sp, ["sponsor_name","name"], "Sponsor");
      sponsorMessages.push({
        id: `sponsor_break_${String(pick(sp, ["sponsor_id","id"], sponsorName))}_${clampISO(next.currentDateISO)}`,
        date: clampISO(next.currentDateISO),
        from: "Commercial",
        tag: "Sponsors",
        subject: `${sponsorName} ends partnership`,
        body: `Satisfaction fell to ${Math.round(satisfaction)}%. ${note} The sponsor has terminated the agreement.`,
      });
      return {
        ...sp,
        status: "terminated",
        end_date: clampISO(next.currentDateISO),
        satisfaction,
        relationship_note: note,
        objective_type: objective.type,
        objective_target: objective.target,
      };
    }

    return {
      ...sp,
      satisfaction,
      relationship_note: note,
      objective_type: objective.type,
      objective_target: objective.target,
    };
  });

  const activeForTeam = updated.filter((sp) =>
    String(pick(sp, ["team_id","team","constructor"], "")) === String(teamId) &&
    !["terminated","expired"].includes(String(pick(sp, ["status"], "active")).toLowerCase())
  );
  const avgSatisfaction = activeForTeam.length
    ? activeForTeam.reduce((sum, sp) => sum + Number(pick(sp, ["satisfaction"], 70) || 70), 0) / activeForTeam.length
    : 50;

  const brand = (next?.teamBrands || []).find((row) =>
    String(pick(row, ["team_id","team","constructor"], "")) === String(teamId)
  );
  const expectation = String(pick(brand || {}, ["board_expectation"], "")).toLowerCase();
  const baseCommercial =
    /championship|title/.test(expectation) ? 72 :
    /race_wins|win/.test(expectation) ? 64 :
    /podium/.test(expectation) ? 58 :
    /points|midfield/.test(expectation) ? 50 : 42;

  const oldCommercial = Number.isFinite(Number(next?.commercialScore))
    ? Number(next.commercialScore)
    : baseCommercial;
  const breakPenalty = sponsorMessages.length * 8;
  const trend = relationshipCount ? relationshipDeltaTotal / relationshipCount : 0;
  next.commercialScore = Math.max(0, Math.min(100,
    Math.round(oldCommercial * 0.72 + avgSatisfaction * 0.28 + trend * 0.35 - breakPenalty)
  ));
  next.sponsorsContracts = updated;
  if (sponsorMessages.length) next.inbox = [...sponsorMessages, ...(next.inbox || [])];
  return next;
}

// Prize money from the season's financial rules: per constructor point the
// team scored at this race, plus the win bonus. One transaction per race,
// keyed by season and date, so finalising twice never pays twice.
function prizeMoneyRule(gs, year) {
  const rows = Array.isArray(gs?.financialRules) && gs.financialRules.length ? gs.financialRules : (gs?.dbFinancialRules || []);
  return rows.find((row) => {
    const from = Number(row?.year_from ?? row?.year ?? -Infinity);
    const to = Number(row?.year_to ?? row?.year ?? Infinity);
    return year >= from && year <= to;
  }) || null;
}

function prizeMoneyTransaction(gs, classification, { teamId, year, today, gpName }) {
  const rule = prizeMoneyRule(gs, year);
  if (!rule || !Array.isArray(classification)) return null;
  const perPoint = Number(rule.prize_money_per_point) || 0;
  const winBonus = Number(rule.win_bonus) || 0;
  const rows = classification.filter((row) => String(row?.team_id ?? "") === String(teamId));
  const points = rows.reduce((sum, row) => sum + (Number(row?.constructor_points ?? row?.points) || 0), 0);
  const won = rows.some((row) => Number(row?.position) === 1 && !row?.retired);
  const amount = Math.round(points * perPoint + (won ? winBonus : 0));
  if (amount <= 0) return null;
  return {
    id: `tx_prize_${year}_${today}`,
    category: "Prize Money",
    desc: `Prize money @ ${gpName} — ${points} pt${points === 1 ? "" : "s"}${won ? " + win bonus" : ""}`,
    amount,
    sig: `prize:${teamId}:${year}:${today}`,
  };
}

export function awardRaceBonuses(next, race, gpName, classification = null) {
  const year = Number(next.activeYear);
  const teamId = getTeamId(next.team || {});
  const today = clampISO(next.currentDateISO);

  const driverRows = activeDriverContracts(next,{teamId});

  const txPilot = [];
  for (const c of driverRows) {
    const driverId = pick(c, ["driver_id","person_id","id"]);
    const name = pick(c, ["driver_name","name"], `Driver ${driverId}`);
    const pos = findDriverFinishPos(race, driverId);
    if (!pos) continue;

    const bonusWin = Number(pick(c, ["bonus_win"], 0)) || 0;
    const bonusPod = Number(pick(c, ["bonus_podium"], 0)) || 0;

    if (pos === 1 && bonusWin) {
      txPilot.push({
        id: `tx_bonusdrv_win_${driverId}_${today}`,
        dateISO: today,
        type: "expense",
        category: "Bonus - Driver",
        desc: `${name} — Win bonus @ ${gpName}`,
        amount: -Math.abs(bonusWin),
        sig: `bonusDwin:${teamId}:${year}:${driverId}:${today}`,
      });
    } else if ((pos === 2 || pos === 3) && bonusPod) {
      txPilot.push({
        id: `tx_bonusdrv_podium_${driverId}_${today}`,
        dateISO: today,
        type: "expense",
        category: "Bonus - Driver",
        desc: `${name} — Podium bonus @ ${gpName}`,
        amount: -Math.abs(bonusPod),
        sig: `bonusDpod:${teamId}:${year}:${driverId}:${today}`,
      });
    }
  }

  const sponsors = preferLiveRows(next,"sponsorsContracts","dbSponsorsContracts");
  const spRows = sponsors.filter(r => {
    const y = Number(pick(r, ["year","season_year","start_year"], NaN));
    const tid = String(pick(r, ["team_id","team","constructor"]));
    const status = String(pick(r, ["status"], "active")).toLowerCase();
    return y === year && tid === String(teamId) && !["terminated","expired"].includes(status);
  });

  const teamDriverIds = (next.drivers || []).filter(d => resolveDriverTeamId(next, d) === String(teamId))
    .map(d => String(d.driver_id));

  const anyWin = race.some(r => rPos(r) === 1 && teamDriverIds.includes(String(r.driver?.driver_id)));
  const anyPod = race.some(r => (rPos(r) === 2 || rPos(r) === 3) && teamDriverIds.includes(String(r.driver?.driver_id)));

  const txSponsor = [];
  for (const s of spRows) {
    const name = pick(s, ["sponsor_name","name"], "Sponsor");
    const bonusWin = Number(pick(s, ["bonus_win"], 0)) || 0;
    const bonusPod = Number(pick(s, ["bonus_podium"], 0)) || 0;

    if (anyWin && bonusWin) {
      txSponsor.push({
        id: `tx_spon_win_${String(s.sponsor_id || name)}_${today}`,
        dateISO: today,
        type: "income",
        category: "Bonus - Sponsor",
        desc: `${name} — Win bonus @ ${gpName}`,
        amount: Math.abs(bonusWin),
        sig: `bonusSwin:${teamId}:${year}:${String(s.sponsor_id || name)}:${today}`,
      });
    } else if (anyPod && bonusPod) {
      txSponsor.push({
        id: `tx_spon_pod_${String(s.sponsor_id || name)}_${today}`,
        dateISO: today,
        type: "income",
        category: "Bonus - Sponsor",
        desc: `${name} — Podium bonus @ ${gpName}`,
        amount: Math.abs(bonusPod),
        sig: `bonusSpod:${teamId}:${year}:${String(s.sponsor_id || name)}:${today}`,
      });
    }
  }

  let paid=next;
  const prize=prizeMoneyTransaction(next,classification,{teamId,year,today,gpName});
  if(prize){
    paid=applyFinanceTransaction(paid,{
      teamId,
      amount:prize.amount,
      category:prize.category,
      subtype:"prize_money",
      desc:prize.desc,
      sig:prize.sig,
      id:prize.id,
      source:"race_result",
      sourceId:[year,today,gpName].join(":"),
      dateISO:today,
    });
  }
  for(const tx of [...txPilot,...txSponsor]){
    const subtype=String(tx.sig||"").startsWith("bonusDwin:")
      ?"driver_win_bonus"
      :String(tx.sig||"").startsWith("bonusDpod:")
        ?"driver_podium_bonus"
        :String(tx.sig||"").startsWith("bonusSwin:")
          ?"sponsor_win_bonus"
          :"sponsor_podium_bonus";
    paid=applyFinanceTransaction(paid,{
      teamId,
      amount:tx.amount,
      category:tx.category,
      subtype,
      desc:tx.desc,
      sig:tx.sig,
      id:tx.id,
      source:"race_result",
      sourceId:[year,today,gpName].join(":"),
      dateISO:today,
    });
  }

  return paid;
}


function qualifyingReferenceLapMs(gs,gp){
  const trackId=String(gp?.track_id??gs?.raceWeekendState?.track_id??"");
  const year=Number(gs?.activeYear??gp?.year);
  const layouts=gs?.trackLayoutByYear?.length?gs.trackLayoutByYear:(gs?.dbTrackLayoutByYear||[]);
  const layout=(layouts||[]).find((row)=>{
    if(trackId&&String(row?.track_id??row?.circuit_id??"")!==trackId)return false;
    const from=Number(row?.year_from??row?.year??-Infinity);
    const to=Number(row?.year_to??row?.year??Infinity);
    return (!Number.isFinite(year)||year>=from&&year<=to);
  })||{};
  const km=Number(layout?.lap_length_km??gp?.lap_length_km??4.5);
  const safeKm=Number.isFinite(km)&&km>0?km:4.5;
  return Math.round((safeKm/205)*3600000);
}

export function simulateQualifyingSession(gs,{
  roundIndex,
  gp,
  raceEntryOverride=null,
  sessionKey="qualifying",
  eligibleDriverIds=null,
}={}){
  let next=ensureTemporaryReplacements(gs,{roundIndex,gp});
  const raceEntryState=raceEntryOverride||buildRaceEntryState(next,{roundIndex,gp});
  next={...next,raceEntryState};

  const allDrivers=(next.drivers||[]).slice();
  const enteredIds=new Set(raceEntryDriverIds(raceEntryState));
  const eligibleSet=Array.isArray(eligibleDriverIds)&&eligibleDriverIds.length
    ?new Set(eligibleDriverIds.map(String))
    :null;
  const drivers=allDrivers.filter((driver)=>{
    const did=String(driver?.driver_id??driver?.id??"");
    return enteredIds.has(did)&&(!eligibleSet||eligibleSet.has(did));
  });
  const ratings=next.driverRatings||[];
  const activeYear=Number(next?.activeYear);
  const gpEntropyId=gp?.gp_id||gp?.id||gp?.track_id||`round_${Number(roundIndex)+1}`;
  const sessionWeather=weekendWeatherSession(next,next?.raceWeekendState?.active_session_id||sessionKey);
  const wet=sessionWeather?sessionWeatherIsWet(sessionWeather):isWetGP(gp);
  const weatherPerformance=sessionWeatherPerformanceMultiplier(sessionWeather);
  const referenceLapMs=qualifyingReferenceLapMs(next,gp);

  const driverById=new Map(drivers.map((driver)=>[
    String(driver?.driver_id??driver?.id??""),
    driver,
  ]));
  const entrants=drivers.map((driver)=>{
    const driverId=String(driver?.driver_id??driver?.id??"");
    const rating=ratingFor(ratings,driver);
    const teamId=resolveDriverTeamId(next,driver);
    return {
      driverId,
      teamId,
      basePerformance:combinedQualifyingPerformance({gs:next,driver,rating,teamId,wet,gp}),
    };
  });

  const simulated=simulateCanonicalQualifying({
    modelVersion:QUALIFYING_MODEL_VERSION,
    seed:getSaveSeed(next),
    sessionKey:String(sessionKey),
    entropyKey:`${activeYear||"season"}-${gpEntropyId}-${sessionKey}`,
    referenceLapMs,
    weather:{
      wet,
      performanceMultiplier:weatherPerformance,
      state:sessionWeather?.state||null,
      trackWetness:Number(sessionWeather?.track?.start_wetness||0),
      trackGrip:Number(sessionWeather?.track?.grip_index||0),
      airTempC:Number(sessionWeather?.air_temp_c||0),
      trackTempC:Number(sessionWeather?.track_temp_c||0),
    },
    entrants,
  });

  const qualifying=simulated.results.map((row)=>({
    pos:Number(row.position),
    driver:driverById.get(String(row.driver_id)),
    performance:Number(row.performance),
    lap_time_ms:Number(row.lap_time_ms),
    session_key:row.session_key,
    wet_session:Boolean(row.wet_session),
    weather_state:row.weather_state??null,
    track_wetness:Number(row.track_wetness||0),
    track_grip:Number(row.track_grip||0),
    air_temp_c:Number(row.air_temp_c||0),
    track_temp_c:Number(row.track_temp_c||0),
  }));

  return {
    gameState:next,
    raceEntryState,
    qualifying,
    model:simulated.model,
    modelVersion:simulated.modelVersion,
    source:simulated.source,
  };
}

function qualifyingFromOverride(gs,rows=[]){
  const driverById=new Map((gs?.drivers||[]).map((driver)=>[
    String(driver?.driver_id??driver?.id??""),
    driver,
  ]));
  return (rows||[])
    .map((row,index)=>{
      const driverId=String(row?.driver_id??row?.driver?.driver_id??"");
      const driver=driverById.get(driverId);
      if(!driver)return null;
      return {
        pos:Number(row?.position??row?.pos??index+1),
        driver,
        performance:Number(row?.performance??row?.score??0),
        lap_time_ms:row?.best_time_ms??row?.lap_time_ms??null,
        status:row?.status??null,
      };
    })
    .filter(Boolean)
    .sort((a,b)=>a.pos-b.pos);
}

function startingGridFromOverride(gs,rows=[]){
  const driverById=new Map((gs?.drivers||[]).map((driver)=>[
    String(driver?.driver_id??driver?.id??""),
    driver,
  ]));
  return (rows||[])
    .map((row,index)=>{
      const driverId=String(row?.driver_id??row?.driver?.driver_id??"");
      const driver=driverById.get(driverId);
      if(!driver)return null;
      return {
        pos:Number(row?.grid??row?.position??row?.pos??index+1),
        driver,
        performance:Number(row?.qualifying_performance??row?.performance??row?.score??0),
        lap_time_ms:row?.best_time_ms??row?.qualifying_time_ms??row?.lap_time_ms??null,
        qualifying_position:Number(row?.qualifying_position??row?.position??index+1),
        penalty_places:Number(row?.penalty_places??0),
      };
    })
    .filter(Boolean)
    .sort((a,b)=>a.pos-b.pos);
}

export async function runRaceWeekend(gs, {
  roundIndex,
  gp,
  qualifyingOverride=null,
  qualifyingClassificationOverride=null,
  startingGridOverride=null,
  raceEntryOverride=null,
  raceOverride=null,
  raceContextOverride=null,
} = {}) {
  const resultIdentity=raceResultIdentity(gs,roundIndex,gp);
  if((Array.isArray(gs?.results)?gs.results:[]).some((result)=>String(result?.key||"")===resultIdentity.resultKey)){
    return gs;
  }

  const hasPersistentGrid=Array.isArray(startingGridOverride)&&startingGridOverride.length>0;
  let qualifyingSession=null;
  let raceEntryState=raceEntryOverride||null;

  if(hasPersistentGrid){
    // RW3 contract: once a Starting Grid exists, Race must never re-run
    // Qualifying. The saved grid is the authoritative race field.
    raceEntryState=raceEntryState||buildRaceEntryState(gs,{roundIndex,gp});
    gs={...gs,raceEntryState};
  }else{
    qualifyingSession=simulateQualifyingSession(gs,{roundIndex,gp,raceEntryOverride});
    gs=qualifyingSession.gameState;
    raceEntryState=qualifyingSession.raceEntryState;
  }
  const next={...gs};
  const allDrivers=(gs.drivers||[]).slice();
  const activeYear=Number(gs?.activeYear);
  const enteredIds=new Set(raceEntryDriverIds(raceEntryState));
  const drivers=allDrivers.filter((d)=>enteredIds.has(String(d?.driver_id??d?.id??"")));
  const ratings=gs.driverRatings||[];
  const teamsById=new Map((gs.teams||[]).map(t=>[String(t.team_id||t.id||t.name),t]));
  const championshipRule=gs?.pointsSystem?.championship_rules||championshipRuleForYear(activeYear);
  const gpEntropyId=gp?.gp_id||gp?.id||gp?.track_id||`round_${Number(roundIndex)+1}`;
  const entropyBase=`${activeYear||"season"}-${gpEntropyId}`;
  const raceOrderRng=rngFor(gs,`${entropyBase}-race-order`);
  const timingRng=rngFor(gs,`${entropyBase}-timing`);
  const incidentRng=rngFor(gs,`${entropyBase}-incidents`);

  const wet=isWetGP(gp);
  const qualy=hasPersistentGrid
    ?startingGridFromOverride(gs,startingGridOverride)
    :Array.isArray(qualifyingOverride)&&qualifyingOverride.length
      ?qualifyingFromOverride(gs,qualifyingOverride)
      :(qualifyingSession?.qualifying||[]);

  const hasRaceOverride=Array.isArray(raceOverride)&&raceOverride.length>0;
  const hasRaceContextOverride=Boolean(
    hasRaceOverride&&
    raceContextOverride&&
    typeof raceContextOverride==="object"
  );
  const preliminaryRace=hasRaceContextOverride
    ?{
        gameState:raceContextOverride.gameState||gs,
        race:raceOverride,
        weather:raceContextOverride.weather||{},
        track:raceContextOverride.track||{},
        rules:raceContextOverride.rules||{},
        strategyState:raceContextOverride.strategyState||gs?.raceWeekendState?.race_strategy||null,
        summary:raceContextOverride.summary||{},
      }
    :simulateManagedRace(gs,{
        gp,
        grid:qualy,
        ratings,
        roundIndex,
      });
  const existingRaceControlPlan=gs?.raceWeekendState?.race_strategy?.race_control_plan||null;
  const raceControlPlan=hasRaceOverride
    ?raceContextOverride?.raceControlPlan??existingRaceControlPlan
    :existingRaceControlPlan||createRaceControlPlan(preliminaryRace.gameState,{
      gp,
      race:preliminaryRace.race,
      weather:preliminaryRace.weather,
      track:preliminaryRace.track,
    });
  // RW5.3D: autosim now performs a second deterministic strategy projection
  // against the same Race Control world used by Live Race. Damage therefore
  // exists before later pit decisions instead of being appended after them.
  const managedRace=hasRaceOverride
    ?preliminaryRace
    :simulateManagedRace(preliminaryRace.gameState,{
      gp,
      grid:qualy,
      ratings,
      roundIndex,
      raceControlPlan,
    });
  gs=managedRace.gameState;
  Object.assign(next,managedRace.gameState);
  const raceWet=Boolean(managedRace?.weather?.wet_race)||wet;
  const rawRace = hasRaceOverride
    ? raceOverride
        .map((row,index)=>({
          ...row,
          pos:Number(row?.pos??row?.position??index+1),
          retired:Boolean(row?.retired),
          status:row?.status||(row?.retired?"DNF":"Finished"),
        }))
        .sort((a,b)=>Number(a.pos)-Number(b.pos))
    : applyRetirements(gs, managedRace.race, ratings, roundIndex, incidentRng, raceControlPlan);
  const race=materializeOfficialRaceRows(rawRace,{raceControlPlan});

  const gpName = gp?.gp_name || gp?.name || `Round ${roundIndex+1}`;
  const {year,round,gpId,resultKey}=resultIdentity;
  const isFinalRound=Array.isArray(gs?.calendar)&&gs.calendar.length>0
    ? round>=gs.calendar.length
    : false;

  const classification = race.map((row, index) => {
    const position=Number(row?.pos??index+1);
    const classified=!Boolean(row?.retired);
    const fastestLap=Boolean(row?.fastest_lap);
    return {
      position,
      driver_id: row.driver?.driver_id ?? null,
      team_id: resolveDriverTeamId(gs, row.driver),
      points: racePointsForResult({
        year,position,fastestLap,classified,isFinalRound,constructor:false,
      }),
      constructor_points: racePointsForResult({
        year,position,fastestLap,classified,isFinalRound,constructor:true,
      }),
      status: row.status || (row.retired ? "DNF" : "Finished"),
      retired: Boolean(row.retired),
      retirement_reason: row.retirement_reason || null,
      laps_completed: row.laps_completed ?? (row.retired ? null : row.race_laps ?? null),
      race_laps: row.race_laps ?? null,
      incident_lap: row.incident_lap ?? null,
      incident_sector: row.incident_sector ?? null,
      incident_severity: row.incident_severity ?? null,
      incident_severity_score: row.incident_severity_score ?? null,
      incident_with_driver_id: row.incident_with_driver_id ?? null,
      incident_kind:row.incident_kind??null,
      incident_reason:row.incident_reason??null,
      damage_state:row.damage_state?structuredClone(row.damage_state):null,
      damage_severity:row.damage_severity??row.damage_state?.severity??"none",
      damaged_components:Array.isArray(row.damaged_components)?[...row.damaged_components]:[],
      damage_pace_loss_s_per_lap:Number(row?.damage_state?.pace_loss_s_per_lap||0),
      pit_stops: Array.isArray(row.pit_stops) ? row.pit_stops.map((stop)=>({...stop})) : [],
      stints: Array.isArray(row.stints) ? row.stints.map((stint)=>({...stint})) : [],
      tyre_supplier: row.tyre_supplier ?? null,
      start_tyre_id: row.start_tyre_id ?? null,
      finish_tyre_id: row.finish_tyre_id ?? null,
      tyre_condition_finish: row.tyre_condition_finish ?? null,
      strategy_summary: row.strategy_summary ? {...row.strategy_summary} : null,
      total_time_ms: row.total_time_ms,
      gap_to_winner_ms: row.gap_to_winner_ms,
      gap_to_previous_ms: row.gap_to_previous_ms,
      best_lap_ms: row.best_lap_ms,
      best_lap_number: row.best_lap_number ?? null,
      fastest_lap: fastestLap,
    };
  });

  const historicalScoreEvents=(Array.isArray(gs?.results)?gs.results:[])
    .filter((event)=>Number(event?.year??event?.season_year)===Number(year))
    .map((event)=>({
      round:Number(event?.round??event?.round_number??0),
      classification:Array.isArray(event?.classification)?event.classification:[],
    }));
  const scoreEvents=[...historicalScoreEvents,{round,classification}];

  const driverEventsFor=(events)=>{
    const byDriver=new Map();
    for(const event of events){
      for(const row of event.classification){
        const id=String(row?.driver_id??row?.id??"");
        if(!id)continue;
        if(!byDriver.has(id))byDriver.set(id,[]);
        byDriver.get(id).push({round:event.round,points:Number(row?.points||0)});
      }
    }
    return byDriver;
  };
  const priorDriverEvents=driverEventsFor(historicalScoreEvents);
  const driverEvents=driverEventsFor(scoreEvents);

  const previousDriverStandings=gs.standings?.drivers||[];
  const driverById=new Map(allDrivers.map((d)=>[String(d?.driver_id??d?.id??""),d]));
  const previousStandingById=new Map(previousDriverStandings.map((row)=>[String(row?.driver_id??""),row]));
  const championshipDriverIds=new Set([
    ...driverEvents.keys(),
    ...previousStandingById.keys(),
    ...drivers.map((d)=>String(d?.driver_id??d?.id??"")).filter(Boolean),
  ]);
  const driverStandings=[...championshipDriverIds].map((id)=>{
    const d=driverById.get(String(id))||{};
    const previous=previousStandingById.get(String(id))||{};
    return {
      driver_id:id,
      name:d.display_name || d.name || `${d.first_name ?? ""} ${d.last_name ?? ""}`.trim() || previous.name || id,
      team_id:resolveDriverTeamId(gs,d)||previous.team_id||null,
      points:championshipPointsWithStandingCarry({
        previousPoints:previous.points,
        priorEvents:priorDriverEvents.get(id)||[],
        nextEvents:driverEvents.get(id)||[],
        countingRule:championshipRule.driverCounting,
      }),
    };
  })
    .sort((a,b)=>b.points-a.points||String(a.name||"").localeCompare(String(b.name||"")))
    .map((row,index)=>({...row,position:index+1}));

  const teamRaceEventsFor=(events)=>{
    const byTeam=new Map();
    if(!championshipRule.constructorChampionship)return byTeam;
    for(const event of events){
      const perTeam=new Map();
      for(const row of event.classification){
        const teamId=String(row?.team_id??row?.constructor_id??"");
        if(!teamId)continue;
        const points=Number(row?.constructor_points??row?.points??0)||0;
        if(championshipRule.constructorCarsScoring==="best_one"){
          perTeam.set(teamId,Math.max(perTeam.get(teamId)||0,points));
        }else{
          perTeam.set(teamId,(perTeam.get(teamId)||0)+points);
        }
      }
      for(const [teamId,points] of perTeam){
        if(!byTeam.has(teamId))byTeam.set(teamId,[]);
        byTeam.get(teamId).push({round:event.round,points});
      }
    }
    return byTeam;
  };
  const priorTeamRaceEvents=teamRaceEventsFor(historicalScoreEvents);
  const teamRaceEvents=teamRaceEventsFor(scoreEvents);
  const previousTeamStandings=gs.standings?.teams||[];
  const previousTeamStandingById=new Map(previousTeamStandings.map((row)=>[
    String(row?.team_id??row?.constructor_id??""),
    row,
  ]));

  const teamIds=new Set([
    ...(gs.teams||[]).map(getTeamId).filter(Boolean),
    ...teamRaceEvents.keys(),
    ...previousTeamStandingById.keys(),
  ]);
  const teamStandings=championshipRule.constructorChampionship
    ?[...teamIds].map((team_id)=>{
        const previous=previousTeamStandingById.get(String(team_id))||{};
        return {
          team_id,
          team_name:teamsById.get(team_id)?.team_name||teamsById.get(team_id)?.name||previous.team_name||team_id,
          points:championshipPointsWithStandingCarry({
            previousPoints:previous.points,
            priorEvents:priorTeamRaceEvents.get(team_id)||[],
            nextEvents:teamRaceEvents.get(team_id)||[],
            countingRule:championshipRule.constructorCounting,
          }),
        };
      })
      .sort((a,b)=>b.points-a.points||String(a.team_name||"").localeCompare(String(b.team_name||"")))
      .map((row,index)=>({...row,position:index+1}))
    :[];

  next.standings={drivers:driverStandings,teams:teamStandings};

  const persistedQualifying=Array.isArray(qualifyingClassificationOverride)&&qualifyingClassificationOverride.length
    ?qualifyingClassificationOverride
    :qualy.map((row)=>({
      position:row.qualifying_position??row.pos,
      driver_id:row.driver?.driver_id??null,
      team_id:resolveDriverTeamId(gs,row.driver),
      best_time_ms:row.lap_time_ms??null,
      status:"QUALIFIED",
    }));

  const resultEntry = {
    key: resultKey,
    engine_version:String(gs?.raceWeekendState?.engine_version||"legacy"),
    seed:gs?.raceWeekendState?.canonical_race_runtime?.state?.seed??getSaveSeed(gs),
    year,
    round,
    gp_id: gpId,
    name: gpName,
    dateISO: clampISO(gs.currentDateISO),
    qualifying: persistedQualifying.map((row,index) => ({
      position:Number(row?.position??index+1),
      driver_id:row?.driver_id??row?.driver?.driver_id??null,
      team_id:row?.team_id??resolveDriverTeamId(gs,row?.driver),
      best_time_ms:row?.best_time_ms??row?.lap_time_ms??null,
      status:row?.status??"QUALIFIED",
    })),
    startingGrid: qualy.map((row,index)=>({
      grid:Number(row.pos??index+1),
      driver_id:row.driver?.driver_id??null,
      team_id:resolveDriverTeamId(gs,row.driver),
      qualifying_position:Number(row.qualifying_position??row.pos??index+1),
      penalty_places:Number(row.penalty_places??0),
    })),
    raceEntry: raceEntryState.entries.map((entry) => ({ ...entry })),
    raceStrategy:managedRace.summary,
    weather:managedRace.weather,
    track:managedRace.track,
    classification,
  };

  const performancePass=applyRacePerformanceEvaluation(next,resultEntry);
  Object.assign(next,performancePass.gameState);

  // D6.2: public reputation reacts gradually to actual performance versus
  // machinery/teammate expectations. This mutates Save World reputation only;
  // Overall and permanent driving attributes are untouched.
  const reputationPass=applyRaceReputation(next,performancePass.resultEntry);
  Object.assign(next,reputationPass.gameState);
  const evaluatedResultEntry=reputationPass.resultEntry;

  // D6.3B: teammate results, qualifying comparisons and teammate contact
  // evolve the persistent relationship graph after each completed GP.
  Object.assign(next,applyRaceTeammateDynamics(next,evaluatedResultEntry));

  // D6.3E: global Driver ↔ Driver rivalries are independent of team membership.
  // Collisions, genuinely close finishes and close title fights can build a
  // persistent rivalry while Respect evolves separately.
  Object.assign(next,applyRaceDriverRivalries(next,evaluatedResultEntry,{standings:driverStandings}));

  next.results = [
    ...(Array.isArray(gs.results) ? gs.results.filter((r) => r?.key !== resultKey) : []),
    evaluatedResultEntry,
  ];

  next.lastRace = {
    roundIndex,
    gpName,
    date: gs.currentDateISO,
    qualy,
    qualifying:evaluatedResultEntry.qualifying,
    startingGrid:evaluatedResultEntry.startingGrid,
    race,
    classification:evaluatedResultEntry.classification,
    driverStandings,
    teamStandings,
    strategySummary:managedRace.summary,
    weather:managedRace.weather,
    track:managedRace.track,
    resultKey,
  };

  const afterBonuses = awardRaceBonuses(next, race, gpName, evaluatedResultEntry.classification);
  const afterRelations = updateSponsorRelationships(afterBonuses);
  const afterTeamMorale = applyRaceTeamMorale(afterRelations, { gp, race:evaluatedResultEntry.classification });
  const afterTeamReputation = applyRaceTeamReputation(afterTeamMorale, { gp, race:evaluatedResultEntry.classification });
  const afterInjuries = applyRaceHealthOutcomes(afterTeamReputation, { gp, race });
  const afterPlayerWear = applyRaceComponentWear(afterInjuries, { gp, race });
  let afterWear = applyAIRaceComponentWear(afterPlayerWear, { gp, race });

  const wornComponents=(afterWear?.garage?.cars||[])
    .filter((car)=>car?.kind==="race")
    .flatMap((car)=>Object.entries(car?.componentCondition||{}).map(([slot,condition])=>({
      car_id:car.id,
      label:car.label||car.id,
      slot,
      condition:Number(condition),
    })))
    .filter((row)=>Number.isFinite(row.condition)&&row.condition<45)
    .sort((a,b)=>a.condition-b.condition);

  if(wornComponents.length){
    const worst=wornComponents.slice(0,4)
      .map((row)=>`${row.label} ${String(row.slot).replaceAll("_"," ")} ${row.condition.toFixed(0)}%`)
      .join(", ");
    afterWear={
      ...afterWear,
      inbox:[
        {
          id:`component_wear_${String(gs.currentDateISO||"date")}_${gpId}`,
          date:gs.currentDateISO,
          unread:true,
          type:"DEV",
          from:"Garage",
          tag:"Reliability",
          subject:"Component wear requires attention",
          body:`The race left critical wear on the car: ${worst}. Worn components now reduce pace and reliability. Review the Car & Garage page before the next event.`,
          actions:[{label:"Open Car & Garage",route:"/Car"}],
        },
        ...(afterWear.inbox||[]),
      ],
    };
  }

  // D6.3F: persistent relationships now have bounded consequences through
  // temporary Mental State. No base ability or raw car pace is modified.
  afterWear=applyRaceRelationshipConsequences(afterWear,evaluatedResultEntry);

  // D6.1: race outcomes feed the central temporary Mental State engine.
  // Use the evaluated result so "points" and "above car expectation" affect
  // morale without duplicating the Driver Form model.
  const qualifyingPos=new Map(qualy.map((row)=>[String(row?.driver?.driver_id??""),Number(row.pos)]));
  const evaluatedByDriver=new Map(
    (evaluatedResultEntry.classification||[]).map((row)=>[String(row?.driver_id??""),row])
  );
  for(const row of race){
    const did=String(row?.driver?.driver_id??"");
    if(!did)continue;
    const evaluated=evaluatedByDriver.get(did)||{};
    const mentalRow={
      ...row,
      points:evaluated?.points,
      driver_performance:evaluated?.driver_performance,
    };
    const performance=evaluated?.driver_performance||null;
    const recentEntries=driverPerformanceEntries(afterWear,did)
      .filter((entry)=>
        String(entry?.year)!==String(performance?.year)||
        String(entry?.round)!==String(performance?.round)
      );
    const rating=ratingFor(
      (afterWear?.driverRatings||[]).length?afterWear.driverRatings:afterWear?.dbDriverRatings,
      row?.driver
    );
    const change=raceMentalStateChange(mentalRow,{
      startPosition:qualifyingPos.get(did),
      expectedPosition:performance?.expected_finish,
      points:evaluated?.points,
      fieldSize:race.length,
      wet:raceWet,
      performance,
      rating,
      recentEntries,
    });
    afterWear=applyDriverMentalState(afterWear,did,{
      deltas:change.deltas,
      source:"race",
      reason:change.reasons.join(" · ")||"Race weekend",
      meta:{
        gp_id:gpId,
        gp_name:gpName,
        finish:Number(row?.pos),
        start:Number(qualifyingPos.get(did)??row?.pos),
        expected_finish:performance?.expected_finish??null,
        expectation_delta:performance?.expectation_delta??null,
        teammate_driver_id:performance?.teammate_driver_id??null,
        teammate_race_delta:performance?.teammate_race_delta??null,
        teammate_qualifying_delta:performance?.teammate_qualifying_delta??null,
        reputation_delta:evaluated?.driver_reputation?.delta??0,
        points:Number(evaluated?.points||0),
        retired:Boolean(row?.retired),
        retirement_reason:row?.retirement_reason||null,
      },
    });
  }

  const reserveReplacements=(raceEntryState.entries||[]).filter((entry)=>entry.entry_type==="reserve_replacement");
  const emergencyReplacements=(raceEntryState.entries||[]).filter((entry)=>entry.entry_type==="emergency_substitute");
  afterWear.inbox = [
    {
      id: `gp_${Date.now()}`,
      date: gs.currentDateISO,
      from: "Race Control",
      type: "GP",
      tag: "Race",
      subject: `${gpName} — Race Report`,
      body: `Winner: ${race.find((r)=>!r.retired)?.driver?.display_name || race.find((r)=>!r.retired)?.driver?.name || "—"}. ${race.filter((r)=>r.retired).length} retirement(s).${reserveReplacements.length ? ` ${reserveReplacements.length} reserve replacement(s) participated.` : ""}${emergencyReplacements.length ? ` ${emergencyReplacements.length} emergency substitute(s) participated.` : ""} Championship points updated.`,
      unread: true,
      actions: [
        { label: "Ver resultados", route: "/Results" },
        { label: "Ver classificação", route: "/Standings" },
      ],
    },
    ...(afterWear.inbox || gs.inbox || []),
  ];

  return afterWear;
}
