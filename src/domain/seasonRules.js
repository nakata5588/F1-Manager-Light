// src/domain/seasonRules.js
// One module for the rules of a season. Every engine asks here instead of
// writing its own "if year <= …" tables:
//
//   seasonRules(gs, year) → {
//     championship   points, dropped scores, shortened races (championshipRules.js)
//     race           refuelling, tyre obligations, default pit plan
//     raceControl    yellows, Safety Car, VSC, red flags and their procedures
//     pit            refuelling service time
//     setup          car setup controls teams may adjust, parc fermé
//     finance        prize money, prize fund, salary ranges, sponsor scale
//     contracts      contract length, buyouts, minimum driver age
//     penalties      penalty rules in force
//   }
//
// Each section starts from the era defaults below. The season tables in the
// database (rules, financial_rules, contract_rules, penalties_rules) override
// a field when they set it, so the data stays the source of truth wherever it
// exists, and every era still has complete rules where it does not.

import { championshipRuleForYear } from "./championshipRules.js";
import { parcFermeApplies } from "./parcFerme.js";

const text=(value)=>String(value??"");
const unwrap=(value)=>(value&&typeof value==="object"&&"result" in value)?value.result:value;
const num=(value,fallback=NaN)=>{
  const raw=unwrap(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const rows=(value)=>Array.isArray(value)?value:[];
const bool=(value)=>{
  const raw=unwrap(value);
  if(typeof raw==="boolean")return raw;
  if(raw===null||raw===undefined||raw==="")return null;
  return /^(1|true|yes|y|sim)$/i.test(text(raw).trim());
};
const yearOf=(gs,year)=>{
  const explicit=num(year,NaN);
  if(Number.isFinite(explicit))return explicit;
  const active=num(gs?.activeYear,NaN);
  return Number.isFinite(active)?active:1980;
};
const byEra=(table,year)=>(table.find((row)=>year<=row.to)||table[table.length-1]);

function liveOrDb(gs,live,db){
  const own=rows(gs?.[live]);
  return own.length?[...own,...rows(gs?.[db])]:rows(gs?.[db]);
}

/** Season row for year-ranged tables (year_from/year_to, or a single year). */
export function seasonRow(list,year){
  const y=Number(year);
  return rows(list).find((row)=>{
    const from=num(row?.year_from??row?.start_year??row?.year,NaN);
    const to=num(row?.year_to??row?.end_year??row?.year,NaN);
    if(!Number.isFinite(from))return false;
    return y>=from&&y<=(Number.isFinite(to)?to:from);
  })||null;
}

// ------------------------------------------------------------------ race --

const RACE_ERAS=Object.freeze([
  {to:1981,rules:{
    era_id:"classic_non_stop",
    label:"Classic non-stop era",
    refuelling_allowed:false,
    refuelling_style:"prohibited",
    mandatory_dry_compounds:1,
    tyre_changes:"optional",
    default_pit_plan:"no_stop",
    undercut_strength:0.15,
    notes:"Race tyre changes are legal but normally reactive. No modern mandatory compound rule is applied.",
  }},
  {to:1983,rules:{
    era_id:"early_refuelling",
    label:"Early refuelling strategy era",
    refuelling_allowed:true,
    refuelling_style:"optional_experimental",
    mandatory_dry_compounds:1,
    tyre_changes:"strategic",
    default_pit_plan:"adaptive",
    undercut_strength:0.55,
    notes:"Mid-race refuelling and deliberate tyre-stop strategies can be used.",
  }},
  {to:1993,rules:{
    era_id:"no_refuelling",
    label:"Tyre strategy era",
    refuelling_allowed:false,
    refuelling_style:"prohibited",
    mandatory_dry_compounds:1,
    tyre_changes:"strategic",
    default_pit_plan:"adaptive",
    undercut_strength:0.70,
    notes:"In-race refuelling is unavailable; tyre stops remain strategic.",
  }},
  {to:2006,rules:{
    era_id:"refuelling",
    label:"Refuelling era",
    refuelling_allowed:true,
    refuelling_style:"strategic_standard",
    mandatory_dry_compounds:1,
    tyre_changes:"strategic",
    default_pit_plan:"adaptive",
    undercut_strength:0.82,
    notes:"Fuel load and tyre strategy interact; no modern two-dry-compound obligation is imposed.",
  }},
  {to:2009,rules:{
    era_id:"refuelling_two_compounds",
    label:"Refuelling and two-compound era",
    refuelling_allowed:true,
    refuelling_style:"strategic_standard",
    mandatory_dry_compounds:2,
    tyre_changes:"strategic",
    default_pit_plan:"one_stop",
    undercut_strength:0.90,
    notes:"Dry races require two dry specifications and in-race refuelling is available.",
  }},
  {to:Infinity,rules:{
    era_id:"modern_no_refuelling",
    label:"Modern no-refuelling era",
    refuelling_allowed:false,
    refuelling_style:"prohibited",
    mandatory_dry_compounds:2,
    tyre_changes:"strategic",
    default_pit_plan:"one_stop",
    undercut_strength:1,
    notes:"Dry races require two dry specifications; in-race refuelling is unavailable.",
  }},
]);

/** Era race-strategy rules, before any season data override. */
export function raceEraRules(yearInput){
  const year=Number(yearInput)||1980;
  const rules={...byEra(RACE_ERAS,year).rules};
  // Confirmed for 2000: the driver keeps one selected dry specification
  // across qualifying and race. Other years are not assumed.
  if(rules.era_id==="refuelling")rules.dry_specification_locked=year===2000;
  return rules;
}

/**
 * Race rules for the season. The season `rules` table may set refuelling
 * explicitly; a non-null value overrides the era default.
 */
export function seasonRaceRules(gs,yearInput){
  const year=yearOf(gs,yearInput);
  const era=raceEraRules(year);
  const row=seasonRow(liveOrDb(gs,"rules","dbRules"),year);
  const allowed=bool(row?.refueling_allowed??row?.refuelling_allowed);
  if(allowed===null||allowed===Boolean(era.refuelling_allowed))return era;
  return {
    ...era,
    refuelling_allowed:allowed,
    refuelling_style:allowed?"optional":"prohibited",
    default_pit_plan:allowed?(era.default_pit_plan==="no_stop"?"one_stop":era.default_pit_plan):"no_stop",
    rules_source:"season_rules",
  };
}

// ---------------------------------------------------------- race control --

export function redFlagHoldingAreaForYear(yearInput){
  const year=Number(yearInput)||1980;
  // From 2015 the normal suspension holding location moved from the starting
  // grid to the pit lane. Earlier eras use the grid.
  return year>=2015?"pit_lane":"starting_grid";
}

export function redFlagClockPolicyForYear(yearInput){
  const year=Number(yearInput)||1980;
  // Track progress always freezes. Modern rules keep formal timekeeping
  // running while accounting for the suspension separately.
  return year>=2015
    ?"timekeeping_continues_suspension_allowance"
    :"track_progress_frozen";
}

const RED_FLAG_WORK_ERAS=Object.freeze([
  {to:1992,policy:{
    id:"historic_restart_service",
    label:"Historic restart service",
    tyre_change:true,
    genuine_accident_repair:true,
    front_wing_adjustment:true,
    routine_component_replacement:true,
    refuelling:false,
    notes:"Historic stoppages and restarts used broader service procedures. D4.5 models tyre work while preserving future damage hooks.",
  }},
  {to:2020,policy:{
    id:"broad_suspension_work",
    label:"Broad suspension work",
    tyre_change:true,
    genuine_accident_repair:true,
    front_wing_adjustment:true,
    routine_component_replacement:true,
    refuelling:false,
    notes:"Cars may be worked on during the suspension. D4.5 models tyres now; component work waits for the damage model.",
  }},
  {to:Infinity,policy:{
    id:"restricted_accident_work",
    label:"Restricted suspension work",
    tyre_change:true,
    genuine_accident_repair:true,
    front_wing_adjustment:true,
    routine_component_replacement:false,
    refuelling:false,
    notes:"Tyres may be changed; only genuine accident damage may be repaired and front-wing aero may be adjusted with existing parts.",
  }},
]);

export function redFlagWorkPolicyForYear(yearInput){
  const year=Number(yearInput)||1980;
  return {...byEra(RED_FLAG_WORK_ERAS,year).policy};
}

const RACE_CONTROL_ERAS=Object.freeze([
  {to:1992,rules:{
    era_id:"pre_standard_safety_car",
    label:"Historic race control",
    local_yellows:true,
    safety_car:false,
    virtual_safety_car:false,
    red_flag:true,
    restart_style:"era_restart",
    safety_car_mode:"not_standardized",
    weather_response_mode:"direct_stoppage_if_unraceable",
    notes:"Local yellows and race stoppages are available; no modern routine Safety Car or VSC system is applied.",
  }},
  {to:2014,rules:{
    era_id:"safety_car_era",
    label:"Safety Car era",
    local_yellows:true,
    safety_car:true,
    virtual_safety_car:false,
    red_flag:true,
    restart_style:"rolling_restart",
    safety_car_mode:"standard",
    weather_response_mode:"safety_car_or_red_flag",
    notes:"Safety Car and red flags are available; VSC is not yet part of race control.",
  }},
  {to:Infinity,rules:{
    era_id:"modern_race_control",
    label:"Modern race control",
    local_yellows:true,
    safety_car:true,
    virtual_safety_car:true,
    red_flag:true,
    restart_style:"modern_restart",
    safety_car_mode:"standard",
    weather_response_mode:"safety_car_or_red_flag",
    notes:"Local yellows, VSC, Safety Car and red flags can be used according to incident severity; VSC remains a local incident mechanism rather than a general weather response.",
  }},
]);

export function raceControlRulesForYear(yearInput){
  const year=Number(yearInput)||1980;
  const {notes,...rules}=byEra(RACE_CONTROL_ERAS,year).rules;
  return {
    ...rules,
    red_flag_holding_area:redFlagHoldingAreaForYear(year),
    red_flag_clock_policy:redFlagClockPolicyForYear(year),
    red_flag_work_policy:redFlagWorkPolicyForYear(year),
    notes,
  };
}

// ------------------------------------------------------------- pit + car --

/** Seconds the refuelling rig adds to a stop: slower in the 1982–83 trial. */
export function pitRefuelServiceSecondsForYear(yearInput){
  const year=num(yearInput,1980);
  return year<=1983?9:6;
}

const SETUP_ERAS=Object.freeze([
  {to:1967,controls:["gearing","suspension"]},
  {to:1976,controls:["wing","gearing","suspension"]},
  {to:1982,controls:["wing","gearing","suspension","ride_height"]},
  {to:2013,controls:["wing","gearing","suspension","ride_height","brake_balance"]},
  // Gear ratios are fixed for the season from 2014.
  {to:Infinity,controls:["wing","suspension","ride_height","brake_balance","differential"]},
]);

/** Car setup controls a team could adjust in the season. */
export function setupControlsForYear(yearInput){
  const year=num(yearInput,1980);
  return [...byEra(SETUP_ERAS,year).controls];
}

// --------------------------------------------------------------- finance --

// Money by era, in the game's USD. 1979–85 and 2004–05 come from
// financial_rules; the other eras are filled at the same scale. Race prize
// money is per constructor point plus a win bonus; the constructors' prize
// fund pays at season end from `prize_fund_top` (champion) down to
// `prize_fund_last`.
const FINANCE_ERAS=Object.freeze([
  {to:1959,prize_money_per_point:1_500,win_bonus:5_000,
    min_salary_driver:2_000,max_salary_driver:30_000,min_salary_staff:1_000,max_salary_staff:15_000,
    reference_driver_salary:12_000,prize_fund_top:400_000,prize_fund_last:50_000,sponsor_scale:0.10},
  {to:1969,prize_money_per_point:3_000,win_bonus:10_000,
    min_salary_driver:5_000,max_salary_driver:80_000,min_salary_staff:3_000,max_salary_staff:40_000,
    reference_driver_salary:35_000,prize_fund_top:800_000,prize_fund_last:100_000,sponsor_scale:0.25},
  {to:1978,prize_money_per_point:8_000,win_bonus:30_000,
    min_salary_driver:30_000,max_salary_driver:400_000,min_salary_staff:20_000,max_salary_staff:150_000,
    reference_driver_salary:200_000,prize_fund_top:1_500_000,prize_fund_last:150_000,sponsor_scale:0.60},
  {to:1985,prize_money_per_point:12_000,win_bonus:50_000,
    min_salary_driver:80_000,max_salary_driver:800_000,min_salary_staff:40_000,max_salary_staff:300_000,
    reference_driver_salary:450_000,prize_fund_top:2_500_000,prize_fund_last:250_000,sponsor_scale:1.00},
  {to:1993,prize_money_per_point:20_000,win_bonus:80_000,
    min_salary_driver:120_000,max_salary_driver:2_000_000,min_salary_staff:60_000,max_salary_staff:600_000,
    reference_driver_salary:450_000,prize_fund_top:6_000_000,prize_fund_last:800_000,sponsor_scale:2.50},
  {to:2003,prize_money_per_point:22_000,win_bonus:90_000,
    min_salary_driver:150_000,max_salary_driver:3_000_000,min_salary_staff:80_000,max_salary_staff:900_000,
    reference_driver_salary:1_000_000,prize_fund_top:20_000_000,prize_fund_last:4_000_000,sponsor_scale:5.00},
  {to:2009,prize_money_per_point:25_000,win_bonus:100_000,
    min_salary_driver:200_000,max_salary_driver:4_000_000,min_salary_staff:100_000,max_salary_staff:1_200_000,
    reference_driver_salary:1_800_000,prize_fund_top:30_000_000,prize_fund_last:6_000_000,sponsor_scale:9.00},
  {to:2020,prize_money_per_point:15_000,win_bonus:150_000,
    min_salary_driver:300_000,max_salary_driver:6_000_000,min_salary_staff:150_000,max_salary_staff:2_000_000,
    reference_driver_salary:1_800_000,prize_fund_top:90_000_000,prize_fund_last:25_000_000,sponsor_scale:7.00},
  {to:Infinity,prize_money_per_point:12_000,win_bonus:150_000,
    min_salary_driver:300_000,max_salary_driver:6_000_000,min_salary_staff:150_000,max_salary_staff:2_000_000,
    reference_driver_salary:3_000_000,prize_fund_top:90_000_000,prize_fund_last:25_000_000,sponsor_scale:7.00},
]);

const FINANCE_FIELDS=Object.freeze([
  "prize_money_per_point","win_bonus","pole_bonus","fastest_lap_bonus",
  "min_salary_driver","max_salary_driver","min_salary_staff","max_salary_staff",
]);

export function financeEraDefaults(yearInput){
  const year=Number(yearInput)||1980;
  const {to,...defaults}=byEra(FINANCE_ERAS,year);
  return {currency:"USD",pole_bonus:0,fastest_lap_bonus:0,...defaults};
}

/** Financial rules of the season: financial_rules data over the era defaults. */
export function seasonFinancialRules(gs,yearInput){
  const year=yearOf(gs,yearInput);
  const defaults=financeEraDefaults(year);
  const row=seasonRow(liveOrDb(gs,"financialRules","dbFinancialRules"),year);
  const out={...defaults,year,source:row?"season_data":"era_defaults"};
  if(row){
    for(const key of FINANCE_FIELDS){
      const value=num(row?.[key],NaN);
      if(Number.isFinite(value))out[key]=value;
    }
    const top=num(row?.constructors_prize_top,NaN);
    const last=num(row?.constructors_prize_last,NaN);
    if(Number.isFinite(top))out.prize_fund_top=top;
    if(Number.isFinite(last))out.prize_fund_last=last;
    if(row?.currency)out.currency=text(unwrap(row.currency));
  }
  out.prize_fund_last=Math.min(out.prize_fund_top,out.prize_fund_last);
  out.max_salary_driver=Math.max(out.min_salary_driver,out.max_salary_driver);
  out.max_salary_staff=Math.max(out.min_salary_staff,out.max_salary_staff);
  return out;
}

// ------------------------------------------------------------- contracts --

const CONTRACT_ERAS=Object.freeze([
  {to:1985,max_length_y:3,buyout_fee_min:50_000,buyout_fee_max:500_000},
  {to:2003,max_length_y:4,buyout_fee_min:200_000,buyout_fee_max:3_000_000},
  {to:Infinity,max_length_y:5,buyout_fee_min:500_000,buyout_fee_max:10_000_000},
]);

function parseClauses(row){
  if(row?.clauses&&typeof row.clauses==="object")return row.clauses;
  try{return JSON.parse(text(unwrap(row?.clauses_json))||"{}");}catch{return {};}
}

/** Contract rules of the season: contract_rules data over the era defaults. */
export function seasonContractRules(gs,yearInput){
  const year=yearOf(gs,yearInput);
  const era=byEra(CONTRACT_ERAS,year);
  const row=seasonRow(liveOrDb(gs,"contractRules","dbContractRules"),year);
  const clauses={
    buyout_fee_min:era.buyout_fee_min,
    buyout_fee_max:era.buyout_fee_max,
    ...parseClauses(row),
  };
  const buyout=bool(row?.buyout_allowed);
  const options=rows(row?.options_allowed).length
    ?row.options_allowed
    :text(unwrap(row?.options_allowed_csv)||"team_option,performance_clause").split(",").map((s)=>s.trim()).filter(Boolean);
  return {
    ...(row||{}),
    year,
    source:row?.source??(row?"season_data":"era_defaults"),
    year_from:num(row?.year_from,year),
    year_to:num(row?.year_to,year),
    buyout_allowed:buyout===null?true:buyout,
    options_allowed:options,
    options_allowed_csv:options.join(","),
    min_length_y:num(row?.min_length_y,1),
    max_length_y:num(row?.max_length_y,era.max_length_y),
    max_drivers_contracts:num(row?.max_drivers_contracts,3),
    // No dedicated field in the database yet: 18 is the conservative default.
    min_driver_age:num(row?.min_driver_age,18),
    clauses,
    clauses_json:JSON.stringify(clauses),
  };
}

// ------------------------------------------------------------- penalties --

export function seasonPenaltyRules(gs,yearInput){
  const year=yearOf(gs,yearInput);
  const live=rows(gs?.penaltiesRules);
  return (live.length?live:rows(gs?.dbPenaltiesRules)).filter((row)=>{
    const from=num(row?.year_from,-Infinity);
    const to=num(row?.year_to,Infinity);
    return year>=from&&year<=to;
  });
}

// ------------------------------------------------------------------- all --

/** Every rule of the season in one object. */
export function seasonRules(gs,yearInput){
  const year=yearOf(gs,yearInput);
  return {
    year,
    championship:championshipRuleForYear(year),
    race:seasonRaceRules(gs,year),
    raceControl:raceControlRulesForYear(year),
    pit:{refuel_service_s:pitRefuelServiceSecondsForYear(year)},
    setup:{controls:setupControlsForYear(year),parc_ferme:parcFermeApplies(year)},
    finance:seasonFinancialRules(gs,year),
    contracts:seasonContractRules(gs,year),
    penalties:seasonPenaltyRules(gs,year),
  };
}
