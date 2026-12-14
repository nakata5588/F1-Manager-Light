// src/domain/teamEconomy.js
// Shared money rules for every team, player and AI alike: sponsor income and
// objectives, running costs (salaries, facilities, engine supply), race prize
// money and the end-of-season constructors' prize fund.
//
// Reference: F1 Manager and Motorsport Manager. AI teams live under the same
// rules as the player, prize money follows the results and the constructors'
// position decides most of the commercial income at the end of the season.

import { isDriverContract } from "./contractRoles.js";
import { contractActiveForYear, preferLiveRows } from "./liveContracts.js";

const text=(value)=>String(value??"");
const unwrap=(value)=>(value&&typeof value==="object"&&"result" in value)?value.result:value;
const num=(value,fallback=0)=>{
  const raw=unwrap(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const pick=(row,keys,fallback=undefined)=>{
  for(const key of keys){
    const value=unwrap(row?.[key]);
    if(value!==undefined&&value!==null&&value!=="")return value;
  }
  return fallback;
};
const rows=(value)=>Array.isArray(value)?value:[];
const teamIdOf=(row)=>text(pick(row,["team_id","team","constructor","constructor_id"],""));

// ---------------------------------------------------------------- sponsors --

export function sponsorAnnualValue(sp){
  return Math.max(0,num(pick(sp,["annual_income","anual_income","value_year"],0),0));
}

export function sponsorUpfront(sp){
  return Math.max(0,num(pick(sp,["cash_upfront","upfront","signing_fee"],0),0));
}

/**
 * Monthly fee. Contracts store it directly; when it is missing, the annual
 * value minus the upfront payment is spread over 12 months.
 */
export function sponsorMonthlyFee(sp){
  const direct=num(pick(sp,["monthly_fee","monthly","per_month"],NaN),NaN);
  if(Number.isFinite(direct)&&direct>0)return direct;
  const annual=sponsorAnnualValue(sp);
  if(annual<=0)return 0;
  return Math.max(0,(annual-sponsorUpfront(sp))/12);
}

export function sponsorIsActiveInYear(sp,year){
  const status=text(pick(sp,["status"],"active")).toLowerCase();
  if(["terminated","expired"].includes(status))return false;
  const y=Number(year);
  const startRaw=num(pick(sp,["start_year","year","season_year"],NaN),NaN);
  const endRaw=num(pick(sp,["end_year","until_year"],NaN),NaN);
  const start=Number.isFinite(startRaw)?startRaw:y;
  const end=Number.isFinite(endRaw)?endRaw:start;
  return y>=start&&y<=end;
}

export function teamSponsorContracts(gs,teamId,year){
  return preferLiveRows(gs,"sponsorsContracts","dbSponsorsContracts").filter((sp)=>teamIdOf(sp)===text(teamId)&&sponsorIsActiveInYear(sp,year));
}

export function sponsorIdOf(sp){
  return text(pick(sp,["sponsor_id","id","sponsor_name","name"],"sponsor"));
}

export function sponsorNameOf(sp){
  return text(pick(sp,["sponsor_name","name","sponsor_id"],"Sponsor"));
}

/** Objective type and target, read the same way for the player and the AI. */
export function sponsorObjective(sp){
  const raw=text(pick(sp,["objective_type"],"")).toLowerCase().replace(/\s+/g,"_");
  const penalties=text(pick(sp,["penalties"],"")).toLowerCase();
  let type=raw;
  let target=num(pick(sp,["objective_target","target_value"],NaN),NaN);

  if(!type||type==="performance"){
    if(/no wins?|win/.test(penalties)){type="wins";if(!Number.isFinite(target))target=1;}
    else if(/no podium|podium/.test(penalties)){type="podiums";if(!Number.isFinite(target))target=1;}
    else if(/outside top\s*5/.test(penalties)){type="constructor_position";target=5;}
    else if(/outside top\s*6/.test(penalties)){type="constructor_position";target=6;}
    else if(/no points?|points?/.test(penalties)){type="points";if(!Number.isFinite(target))target=1;}
    else{type="points";if(!Number.isFinite(target))target=5;}
  }
  if(type==="top_6"||type==="top6"){type="constructor_position";target=6;}
  if(type==="top_10"||type==="top10"){type="constructor_position";target=10;}
  if(type==="wins"&&!Number.isFinite(target))target=1;
  if(type==="podiums"&&!Number.isFinite(target))target=2;
  if(type==="points"&&!Number.isFinite(target))target=10;
  if(type==="qualifying"&&!Number.isFinite(target))target=3;
  if(type==="branding")target=1;
  return {type:type||"branding",target:Math.max(1,Number(target||1))};
}

/**
 * Share of the annual value the sponsor claws back when the objective is
 * missed: "-25% if no wins" → 0.25. No percentage → no penalty.
 */
export function sponsorPenaltyShare(sp){
  const raw=text(pick(sp,["penalties"],""));
  const match=raw.match(/(\d+(?:\.\d+)?)\s*%/);
  if(!match)return 0;
  return Math.max(0,Math.min(0.5,Number(match[1])/100));
}

/** The team's season so far: results, points and constructors' position. */
export function teamSeasonMetrics(gs,teamId,year=gs?.activeYear){
  const y=Number(year);
  const events=rows(gs?.results).filter((row)=>Number(row?.year)===y);
  let wins=0;
  let podiums=0;
  let points=0;
  let qualifying=0;
  for(const event of events){
    for(const row of rows(event?.classification)){
      if(text(row?.team_id)!==text(teamId))continue;
      const position=Number(row?.position);
      points+=num(row?.constructor_points??row?.points,0);
      if(position===1&&!row?.retired)wins+=1;
      if(position>=1&&position<=3&&!row?.retired)podiums+=1;
    }
    if(rows(event?.qualifying).some((row)=>text(row?.team_id)===text(teamId)&&Number(row?.position)<=10)){
      qualifying+=1;
    }
  }
  const standing=constructorsPosition(gs,teamId);
  return {
    races:events.length,
    totalRaces:Math.max(1,rows(gs?.calendar).length||events.length||1),
    wins,
    podiums,
    points,
    qualifying,
    constructorPosition:standing.position,
    fieldSize:standing.fieldSize,
  };
}

/** Objective result at the end of the season. Branding deals need only goodwill. */
export function sponsorObjectiveMet(sp,metrics){
  const objective=sponsorObjective(sp);
  if(objective.type==="branding"){
    const satisfaction=num(pick(sp,["satisfaction"],70),70);
    return satisfaction>=35;
  }
  if(objective.type==="constructor_position"){
    const position=Number(metrics?.constructorPosition);
    return Number.isFinite(position)&&position>0&&position<=objective.target;
  }
  return num(metrics?.[objective.type],0)>=objective.target;
}

// ----------------------------------------------------------- prize money --

// Constructors' prize fund by era, paid once at the end of the season. The
// winner gets the top share and every place after it gets a little less, down
// to the last team. financial_rules can override it with
// constructors_prize_top / constructors_prize_last.
const ERA_PRIZE_FUND=Object.freeze([
  {to:1969,top:400_000,last:50_000},
  {to:1978,top:1_500_000,last:150_000},
  {to:1985,top:2_500_000,last:250_000},
  {to:1995,top:6_000_000,last:800_000},
  {to:2009,top:30_000_000,last:6_000_000},
  {to:Infinity,top:90_000_000,last:25_000_000},
]);

export function financialRuleFor(gs,year){
  const source=rows(gs?.financialRules).length?gs.financialRules:rows(gs?.dbFinancialRules);
  const y=Number(year);
  return source.find((row)=>{
    const from=num(row?.year_from??row?.year,-Infinity);
    const to=num(row?.year_to??row?.year,Infinity);
    return y>=from&&y<=to;
  })||null;
}

export function constructorsPrizeFund(gs,year){
  const rule=financialRuleFor(gs,year);
  const era=ERA_PRIZE_FUND.find((row)=>Number(year)<=row.to)||ERA_PRIZE_FUND[ERA_PRIZE_FUND.length-1];
  const top=num(rule?.constructors_prize_top,era.top);
  const last=Math.min(top,num(rule?.constructors_prize_last,era.last));
  return {top,last};
}

/** Prize for a constructors' position: geometric steps from the top share to the last. */
export function constructorsPrizeMoney(gs,year,position,fieldSize){
  const {top,last}=constructorsPrizeFund(gs,year);
  const size=Math.max(1,Math.round(Number(fieldSize)||1));
  const pos=Math.max(1,Math.min(size,Math.round(Number(position)||size)));
  if(size===1)return Math.round(top);
  const ratio=Math.pow(Math.max(1,last)/Math.max(1,top),(pos-1)/(size-1));
  return Math.round(top*ratio/1000)*1000;
}

/** Race prize money: per constructor point plus the win bonus (financial_rules). */
export function racePrizeMoney(gs,year,classification,teamId){
  const rule=financialRuleFor(gs,year);
  const perPoint=num(rule?.prize_money_per_point,0);
  const winBonus=num(rule?.win_bonus,0);
  const teamRows=rows(classification).filter((row)=>text(row?.team_id)===text(teamId));
  const points=teamRows.reduce((sum,row)=>sum+num(row?.constructor_points??row?.points,0),0);
  const won=teamRows.some((row)=>Number(row?.position)===1&&!row?.retired);
  return {amount:Math.max(0,Math.round(points*perPoint+(won?winBonus:0))),points,won};
}

export function constructorsPosition(gs,teamId){
  const standings=rows(gs?.standings?.teams);
  if(!standings.length)return {position:null,fieldSize:0};
  const sorted=standings.slice().sort((a,b)=>
    num(a?.position,999)-num(b?.position,999)||num(b?.points,0)-num(a?.points,0)
  );
  const index=sorted.findIndex((row)=>teamIdOf(row)===text(teamId));
  return {position:index>=0?index+1:null,fieldSize:sorted.length};
}

export function seasonIsComplete(gs,year=gs?.activeYear){
  const calendar=rows(gs?.calendar);
  if(!calendar.length)return false;
  const raced=rows(gs?.results).filter((row)=>Number(row?.year)===Number(year)).length;
  return raced>=calendar.length;
}

// ---------------------------------------------------------- running costs --

function liveRows(gs,live,db){
  return preferLiveRows(gs,live,db);
}

function yearRow(list,teamId,year){
  const forTeam=rows(list).filter((row)=>teamIdOf(row)===text(teamId));
  return forTeam.find((row)=>Number(row?.year)===Number(year))
    ||forTeam.sort((a,b)=>num(b?.year,0)-num(a?.year,0))[0]
    ||null;
}

export function teamBrandRow(gs,teamId,year){
  return yearRow(liveRows(gs,"teamBrands","dbTeamBrands"),teamId,year);
}

export function teamStartingBudget(gs,teamId,year){
  const brand=teamBrandRow(gs,teamId,year);
  return Math.max(0,num(pick(brand,["starting_budget","start_budget","budget_start"],0),0));
}

/** Contracted driver salaries (race and reserve drivers) for the season. */
export function teamDriverPayroll(gs,teamId,year){
  return liveRows(gs,"contracts","dbContracts")
    .filter((row)=>isDriverContract(row)&&teamIdOf(row)===text(teamId)&&contractActiveForYear(row,year))
    .map((row)=>({
      id:text(pick(row,["driver_id","person_id","id"],"driver")),
      name:text(pick(row,["driver_name","name"],"Driver")),
      salary:Math.max(0,num(pick(row,["salary_year","salary","annual_salary","yearly","value_year"],0),0)),
      bonusWin:Math.max(0,num(row?.bonus_win,0)),
      bonusPodium:Math.max(0,num(row?.bonus_podium,0)),
    }))
    .filter((row)=>row.salary>0||row.bonusWin>0||row.bonusPodium>0);
}

export function teamStaffPayroll(gs,teamId,year){
  return liveRows(gs,"staffContracts","dbStaffContracts")
    .filter((row)=>teamIdOf(row)===text(teamId)&&contractActiveForYear(row,year))
    .map((row)=>({
      id:text(pick(row,["staff_id","person_id","id"],"staff")),
      name:text(pick(row,["staff_name","name","person_name"],"Staff")),
      role:text(pick(row,["role","position","job"],"Staff")),
      salary:Math.max(0,num(pick(row,["salary_year","salary","annual_salary","yearly","value_year"],0),0)),
    }))
    .filter((row)=>row.salary>0);
}

export function teamEngineSupplyCost(gs,teamId,year){
  const row=yearRow(liveRows(gs,"teamEngines","dbTeamEngines"),teamId,year);
  return Math.max(0,num(pick(row,["supply_cost","car_supply_cost"],0),0));
}

export function teamMaintenanceCost(gs,teamId,year){
  const brand=teamBrandRow(gs,teamId,year);
  return Math.max(0,num(pick(brand,["maintenance_cost","maintenance","facilities_maintenance"],0),0));
}

/** Annual fixed costs and annual sponsor income, for budgeting and forecasts. */
export function teamAnnualBudgetLines(gs,teamId,year){
  const drivers=teamDriverPayroll(gs,teamId,year).reduce((sum,row)=>sum+row.salary,0);
  const staff=teamStaffPayroll(gs,teamId,year).reduce((sum,row)=>sum+row.salary,0);
  const maintenance=teamMaintenanceCost(gs,teamId,year);
  const engine=teamEngineSupplyCost(gs,teamId,year);
  const sponsorsMonthly=teamSponsorContracts(gs,teamId,year).reduce((sum,sp)=>sum+sponsorMonthlyFee(sp),0);
  return {
    drivers,
    staff,
    maintenance,
    engine,
    fixedCosts:drivers+staff+maintenance+engine,
    sponsorsMonthly,
    sponsorsAnnual:sponsorsMonthly*12,
  };
}

/**
 * Cash the team will lose on fixed costs before the season ends, after the
 * monthly sponsor fees: what the technical department must not spend.
 */
export function projectedOperatingShortfall(gs,teamId,{year=gs?.activeYear,dateISO=gs?.currentDateISO}={}){
  const month=Number(text(dateISO).slice(5,7))||1;
  const monthsLeft=Math.max(0,12-month+1);
  const lines=teamAnnualBudgetLines(gs,teamId,year);
  const monthlyNet=lines.sponsorsMonthly-lines.fixedCosts/12;
  return Math.max(0,Math.round(-monthlyNet*monthsLeft));
}

// ------------------------------------------------------- season boundary --

/**
 * Sponsor deals for the new season. Running deals carry over. AI teams renew
 * the deals that expire, and the new value follows the season just finished:
 * objective met +5% (+5% more for a top-3 constructors' finish), objective
 * missed −the contract's penalty share. The player's expiring deals end and
 * are renegotiated in Finances.
 */
export function sponsorContractsForNewSeason(state,targetYear){
  const previousYear=Number(targetYear)-1;
  const player=text(state?.team?.team_id??state?.team?.id);
  const activeTeams=new Set(rows(state?.teams).map((row)=>text(row?.team_id??row?.id)).filter(Boolean));
  const metricsByTeam=new Map();
  const metricsFor=(teamId)=>{
    if(!metricsByTeam.has(teamId))metricsByTeam.set(teamId,teamSeasonMetrics(state,teamId,previousYear));
    return metricsByTeam.get(teamId);
  };
  const out=[];
  // Only the career's own deals: future historical deals in db* never enter.
  for(const sp of rows(state?.sponsorsContracts)){
    const teamId=teamIdOf(sp);
    const status=text(sp?.status||"active").toLowerCase();
    if(["terminated","expired"].includes(status))continue;
    const end=num(pick(sp,["end_year","until_year"],NaN),NaN);
    if(Number.isFinite(end)&&end>=targetYear){
      out.push({...sp,year:Number(targetYear)});
      continue;
    }
    if(!teamId||teamId===player||!activeTeams.has(teamId))continue;
    if(!sponsorIsActiveInYear(sp,previousYear))continue;

    const metrics=metricsFor(teamId);
    const met=sponsorObjectiveMet(sp,metrics);
    const topThree=Number(metrics?.constructorPosition)>0&&Number(metrics.constructorPosition)<=3;
    const factor=met
      ?1.05*(topThree?1.05:1)
      :Math.max(0.6,1-sponsorPenaltyShare(sp));
    const duration=Math.max(1,Math.round(num(sp?.duration_years,1)));
    const scaled=(value)=>Math.round(num(value,0)*factor/1000)*1000;
    const annual=sponsorAnnualValue(sp);
    const upfront=sponsorUpfront(sp);
    const monthly=sponsorMonthlyFee(sp);
    out.push({
      ...sp,
      year:Number(targetYear),
      start_year:Number(targetYear),
      end_year:Number(targetYear)+duration-1,
      start_date:`${targetYear}-01-01`,
      end_date:`${Number(targetYear)+duration-1}-12-31`,
      anual_income:scaled(annual),
      annual_income:scaled(annual),
      cash_upfront:scaled(upfront),
      monthly_fee:scaled(monthly),
      satisfaction:70,
      status:"active",
      renewed_from:previousYear,
      renewal_factor:Number(factor.toFixed(3)),
    });
  }
  return out;
}
