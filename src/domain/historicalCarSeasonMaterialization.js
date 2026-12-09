// One-time historical starting car specifications for a NEW GAME Season Pack.
// Historical outcomes are never consulted by the live race engine or by season rollover.
// These are inferred technical proxies, not claimed historical hardware measurements.
const num=(v,f=NaN)=>v==null||v===""?f:Number.isFinite(Number(v))?Number(v):f;
const id=(r)=>String(r?.team_id??r?.team??"").trim();
const clamp=(v,a=35,b=98)=>Math.max(a,Math.min(b,v));
const round1=(v)=>Math.round(v*10)/10;

function resultEvidence(proxy){
  const strength=num(proxy?.overall_competitiveness_proxy);
  if(!Number.isFinite(strength))return null;
  const q=num(proxy?.qualifying_index,strength);
  const pct=num(proxy?.classified_finish_rate);
  return {
    year:num(proxy.year),
    team_id:id(proxy),
    race:round1(clamp(42+clamp(strength,0,100)*0.54)),
    qualifying:round1(clamp(42+clamp(q,0,100)*0.54)),
    // Aggregate classification cannot distinguish crashes from mechanical DNF.
    // Keep a neutral baseline rather than inventing the breakdown.
    reliability:75,
    evidence_driver_count:null,
    evidence_result_count:num(proxy?.event_records,0),
    source:"derived_race_results_competitiveness_proxy",
    confidence:"low",
    historical_result_strength:round1(strength),
  };
}

function toSpecs(baseline,year){
  const race=clamp(num(baseline?.race,70));
  const qualifying=clamp(num(baseline?.qualifying,race));
  const reliability=clamp(num(baseline?.reliability,75));
  return {
    year,season_year:year,team_id:id(baseline),
    // Proxy part values seed the existing single technical model and permit
    // subsequent seasons to evolve from the simulated car package.
    chassis_spec:round1(race),
    aero_spec:round1(qualifying),
    gearbox_spec:round1((race+qualifying)/2),
    suspension_spec:round1(race),
    brakes_spec:round1(race),
    cooling_spec:round1(reliability),
    reliability:round1(reliability),
    generation_source:"historical_results_inference",
    historical_baseline_source:baseline.source,
    historical_baseline_confidence:baseline.confidence,
    historical_result_strength:baseline.historical_result_strength??null,
    historical_evidence_driver_count:baseline.evidence_driver_count??null,
    historical_evidence_result_count:baseline.evidence_result_count??null,
  };
}

const SPEC_KEYS=["chassis_spec","aero_spec","gearbox_spec","suspension_spec","brakes_spec","cooling_spec"];

function specMean(row){
  const values=SPEC_KEYS.map(key=>num(row?.[key])).filter(Number.isFinite);
  return values.length?values.reduce((a,b)=>a+b,0)/values.length:NaN;
}

function spread(values){
  const mean=values.reduce((a,b)=>a+b,0)/values.length;
  return {mean,sd:Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length)};
}

// Engine power as the car rating reads it (carPerformance.teamCarPerformance).
export function engineRatingPower(engine){
  if(!engine)return NaN;
  const power=num(engine?.power??engine?.engine_power??engine?.Ovrl??engine?.overall);
  const integration=num(engine?.chassis_integration);
  if(!Number.isFinite(power))return NaN;
  return Number.isFinite(integration)?power*0.82+integration*0.18:power;
}
// Race rating weights (carPerformance): the specs move chassis (0.52), brakes
// (0.06) and suspension (0.06) together; engine power counts 0.28.
const SPEC_RACE_WEIGHT=0.64;
const POWER_RACE_WEIGHT=0.28;

/**
 * Manual specifications keep their scale and their per-team shape (aero vs
 * chassis etc.), but the overall level of each team is re-ordered to match
 * the season's verified results. Hand-entered levels can be badly off
 * (1980: Ferrari above Williams, while the 312T5 scored 8 points). Mapping the
 * results ranking onto the manual distribution keeps the era's spread.
 *
 * With engine power per team, the whole car (specs + engine) is levelled:
 * the engine keeps its real power and the specs absorb the difference, so a
 * strong engine in a poor chassis (Ferrari 1980) stays fast on the straights
 * but no longer ranks the car near the front.
 */
export function calibrateManualCarSpecs(explicitRows,verifiedByTeam,enginePowerByTeam=null){
  const powerOf=(team)=>{
    const value=num(enginePowerByTeam?.get?.(team));
    return Number.isFinite(value)?value:null;
  };
  const withEngine=Boolean(enginePowerByTeam)&&explicitRows.every((row)=>powerOf(id(row))!=null);
  const level=(row)=>{
    const specs=specMean(row);
    if(!withEngine)return specs;
    return specs*SPEC_RACE_WEIGHT+powerOf(id(row))*POWER_RACE_WEIGHT;
  };
  const pairs=explicitRows
    .map(row=>({row,team:id(row),specs:specMean(row),manual:level(row),result:num(verifiedByTeam.get(id(row))?.race)}))
    .filter(p=>Number.isFinite(p.manual)&&Number.isFinite(p.result));
  if(pairs.length<4)return new Map();
  const manual=spread(pairs.map(p=>p.manual));
  const result=spread(pairs.map(p=>p.result));
  if(!(result.sd>0))return new Map();
  const calibrated=new Map();
  for(const p of pairs){
    const target=manual.mean+(p.result-result.mean)*(manual.sd/result.sd);
    const shift=(target-p.manual)/(withEngine?SPEC_RACE_WEIGHT:1);
    const row={...p.row};
    for(const key of SPEC_KEYS){
      const value=num(row[key]);
      if(Number.isFinite(value))row[key]=round1(clamp(value+shift));
    }
    row.generation_source=withEngine?"manual_specs_engine_results_calibrated":"manual_specs_results_calibrated";
    row.historical_baseline_source=verifiedByTeam.get(p.team)?.source??null;
    row.historical_result_strength=verifiedByTeam.get(p.team)?.historical_result_strength??null;
    row.manual_spec_level=round1(p.specs);
    row.calibrated_spec_level=round1(p.specs+shift);
    if(withEngine)row.calibration_engine_power=round1(powerOf(p.team));
    calibrated.set(p.team,row);
  }
  return calibrated;
}

/**
 * Exact-year manual specifications are used, re-levelled to verified results
 * when enough teams have both (see calibrateManualCarSpecs); otherwise verified
 * two-driver results, then an explicitly labelled precomputed Results proxy.
 * Previous-year tech rows are a last resort, never preferred to same-year evidence.
 */
export function materializeHistoricalSeasonCarStats({
  year,teamIds=[],explicitRows=[],inheritedRows=[],resultBaselines=[],resultProxies=[],
  teamEngines=null,
}={}){
  const yr=Number(year);
  const explicitByTeam=new Map(explicitRows.filter(r=>num(r?.year??r?.season_year)===yr).map(r=>[id(r),r]));
  const inheritedByTeam=new Map(inheritedRows.map(r=>[id(r),r]));
  const verifiedByTeam=new Map(resultBaselines
    .filter(r=>num(r?.year)===yr&&r?.confidence==="medium"&&num(r?.evidence_driver_count,0)>=2)
    .map(r=>[id(r),r]));
  const enginePowerByTeam=Array.isArray(teamEngines)&&teamEngines.length
    ?new Map(teamEngines.map((row)=>[id(row),engineRatingPower(row)]).filter(([,power])=>Number.isFinite(power)))
    :null;
  const calibratedByTeam=calibrateManualCarSpecs([...explicitByTeam.values()],verifiedByTeam,enginePowerByTeam);
  const proxyByTeam=new Map(resultProxies
    .filter(r=>num(r?.year)===yr)
    .map(r=>[id(r),resultEvidence(r)]).filter(([,r])=>Boolean(r)));
  return [...new Set(teamIds.map(x=>String(x).trim()).filter(Boolean))]
    .map(team=>{
      if(calibratedByTeam.has(team))return {...calibratedByTeam.get(team),team_id:team,year:yr};
      if(explicitByTeam.has(team))return {...explicitByTeam.get(team),team_id:team,year:yr};
      const evidence=verifiedByTeam.get(team)||proxyByTeam.get(team);
      if(evidence)return toSpecs(evidence,yr);
      const fallback=inheritedByTeam.get(team);
      const sourceYear=num(fallback?.year??fallback?.season_year);
      // Never present a decades-old manual car (e.g. 1980) as an untouched
      // 2000 car. Nearby historical specs can carry over provisionally.
      return fallback&&Number.isFinite(sourceYear)&&yr-sourceYear>=0&&yr-sourceYear<=2
        ?{...fallback,team_id:team,year:yr,
          generation_source:"historical_nearby_spec_carryover",
          historical_baseline_confidence:"low",source_season:sourceYear}
        :null;
    }).filter(Boolean);
}
