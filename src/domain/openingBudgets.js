// src/domain/openingBudgets.js
// Opening budget of every team when a career starts, for any year.
//
// team_brands only carries real budgets for a few seasons (1979–1981, 2004,
// 2025). Before this module a New Game outside those seasons took whatever
// row the lookup found: Benetton 1995 and Red Bull 2010 started with 0, Ferrari
// 1995 with the 1979 budget, Williams 2020 with its 2004 budget (the richest
// team on the grid). Every team now gets a budget on one scale:
//   1. its own team_brands row for the year, or for the year before or after
//      (the data is a season either side of the real figure at most);
//   2. the same for the team it continues from this season (lineage, such as
//      Jaguar -> Red Bull in 2005);
//   3. otherwise an estimate: the era's median budget (team_brands of the
//      year when it has enough teams, else 12M in 1980 money times the era's
//      sponsor scale) times the team's standing, from its constructors'
//      position the season before (1.6x for the champion down to 0.35x for
//      the last); a new entrant gets 0.45x.
// The result is written into gs.teamBrands for the year, which the player's
// New Game, the AI economy (teamStartingBudget) and the New Game preview all
// read, and which careerBoundary carries into the next seasons. A row with no
// maintenance cost gets 1% of the budget (the ratio of the real rows).
//
// Driver contracts have salaries in the data for 1980, 1981 and 2005 only.
// withEstimatedDriverSalaries gives every race, reserve and test contract of
// the season without one the market salary for the driver and role
// (expectedDriverSalary: era anchor x ability x reputation), so payroll is
// never zero.

import { financeEraDefaults } from "./seasonRules.js";
import { predecessorTeamIds, previousSeasonStanding } from "./commercialRights.js";
import { isDriverContract } from "./contractRoles.js";
import { contractActiveForYear } from "./liveContracts.js";
import { expectedDriverSalary } from "./driverContracts.js";

const text=(value)=>String(value??"");
const unwrap=(value)=>(value&&typeof value==="object"&&"result" in value)?value.result:value;
const num=(value,fallback=0)=>{
  const raw=unwrap(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const rows=(value)=>Array.isArray(value)?value:[];
const teamIdOf=(row)=>text(unwrap(row?.team_id??row?.team??row?.constructor_id??row?.id));
const budgetOf=(row)=>num(row?.starting_budget??row?.start_budget??row?.budget_start,0);

export const REFERENCE_BUDGET_1980=12_000_000;
export const STANDING_FACTOR_TOP=1.6;
export const STANDING_FACTOR_LAST=0.35;
export const NEW_ENTRANT_FACTOR=0.45;
export const MAINTENANCE_SHARE=0.01;
const MIN_ROWS_FOR_MEDIAN=4;

// The raw historical table: dbTeamBrands carries the true years. gs.teamBrands
// is the season's (or the career's) copy, already stamped with the year.
function sourceRows(gs){
  return rows(gs?.dbTeamBrands).length?gs.dbTeamBrands:rows(gs?.teamBrands);
}

function rowsAt(list,year){
  return rows(list).filter((row)=>num(row?.year,NaN)===year&&budgetOf(row)>0);
}

function nearestRow(list,teamId,year){
  for(const y of [year,year-1,year+1]){
    const row=rowsAt(list,y).find((candidate)=>teamIdOf(candidate)===teamId);
    if(row)return {row,year:y};
  }
  return null;
}

function median(values){
  const sorted=values.filter((value)=>value>0).sort((a,b)=>a-b);
  return sorted.length?sorted[Math.floor(sorted.length/2)]:0;
}

/** Median opening budget of the era: the year's table when full enough, else the sponsor scale. */
export function eraMedianBudget(gs,yearInput){
  const year=num(yearInput,1980);
  const list=sourceRows(gs);
  const own=rowsAt(list,year).map(budgetOf);
  if(own.length>=MIN_ROWS_FOR_MEDIAN)return median(own);
  const scale=num(financeEraDefaults(year)?.sponsor_scale,1);
  return Math.round(REFERENCE_BUDGET_1980*scale);
}

/** Budget factor for a constructors' position: linear from the top to the last. */
export function standingBudgetFactor(position,fieldSize){
  const size=Math.max(1,Math.round(num(fieldSize,1)));
  if(!Number.isFinite(num(position,NaN)))return NEW_ENTRANT_FACTOR;
  if(size<=1)return STANDING_FACTOR_TOP;
  const share=(Math.max(1,Math.min(size,Math.round(position)))-1)/(size-1);
  return Math.round((STANDING_FACTOR_TOP-(STANDING_FACTOR_TOP-STANDING_FACTOR_LAST)*share)*1000)/1000;
}

const roundBudget=(value)=>Math.max(500_000,Math.round(value/500_000)*500_000);

/**
 * Opening budget of a team for `year`, with where it came from:
 * source "team_brands" (own row), "lineage" (the predecessor's row) or
 * "estimate" (era median x standing).
 */
export function resolveOpeningBudget(gs,teamId,yearInput){
  const year=num(yearInput,1980);
  const id=text(teamId);
  const list=sourceRows(gs);
  const own=nearestRow(list,id,year);
  if(own)return {team_id:id,year,budget:budgetOf(own.row),source:"team_brands",data_year:own.year,row:own.row};
  for(const predecessor of predecessorTeamIds(gs,id,year)){
    const inherited=nearestRow(list,predecessor,year);
    if(inherited)return {team_id:id,year,budget:budgetOf(inherited.row),source:"lineage",data_year:inherited.year,
      predecessor_id:predecessor,row:inherited.row};
  }
  const standing=previousSeasonStanding(gs,id,year-1);
  const factor=standing?standingBudgetFactor(standing.position,standing.field_size):NEW_ENTRANT_FACTOR;
  return {
    team_id:id,
    year,
    budget:roundBudget(eraMedianBudget(gs,year)*factor),
    source:"estimate",
    data_year:null,
    position:standing?.position??null,
    field_size:standing?.field_size??null,
    factor:Math.round(factor*100)/100,
    row:null,
  };
}

/**
 * gs with a team_brands row for every team of the season, each carrying its
 * resolved opening budget (budget_source says how it was found). Rows the
 * season already has keep their colours and facility levels.
 */
export function withOpeningTeamBudgets(gs,yearInput=gs?.activeYear){
  if(!gs)return gs;
  const year=num(yearInput,NaN);
  const teams=rows(gs?.teams);
  if(!Number.isFinite(year)||!teams.length)return gs;
  const live=rows(gs?.teamBrands);
  const out=[];
  for(const team of teams){
    const id=teamIdOf(team);
    if(!id)continue;
    const resolved=resolveOpeningBudget(gs,id,year);
    const current=live.find((row)=>teamIdOf(row)===id&&num(row?.year,year)===year)
      ||live.find((row)=>teamIdOf(row)===id)
      ||resolved.row
      ||{};
    const maintenance=num(current?.maintenance_cost,0);
    out.push({
      ...current,
      team_id:id,
      year,
      team_name:current.team_name??team.team_name??team.name??id,
      starting_budget:resolved.budget,
      budget_source:resolved.source,
      budget_data_year:resolved.data_year,
      maintenance_cost:maintenance>0?maintenance:Math.round(resolved.budget*MAINTENANCE_SHARE/10_000)*10_000,
    });
  }
  const others=live.filter((row)=>!out.some((mine)=>mine.team_id===teamIdOf(row)));
  return {...gs,teamBrands:[...out,...others]};
}

/**
 * gs with a salary on every driver contract of the season that has none
 * (salary_source "estimate"); contracts with a salary are left as they are.
 */
export function withEstimatedDriverSalaries(gs,yearInput=gs?.activeYear){
  if(!gs)return gs;
  const year=num(yearInput,NaN);
  const contracts=rows(gs?.contracts);
  if(!Number.isFinite(year)||!contracts.length)return gs;
  let changed=false;
  const next=contracts.map((row)=>{
    if(!isDriverContract(row)||!contractActiveForYear(row,year))return row;
    if(num(row?.salary??row?.salary_yearly,0)>0)return row;
    const driverId=text(unwrap(row?.driver_id??row?.person_id));
    if(!driverId)return row;
    const salary=expectedDriverSalary(gs,driverId,{role:row?.role});
    if(!(salary>0))return row;
    changed=true;
    return {...row,salary,salary_source:"estimate"};
  });
  return changed?{...gs,contracts:next}:gs;
}

/** Opening economy of a season: team budgets (and maintenance) and driver salaries. */
export function withOpeningEconomy(gs,yearInput=gs?.activeYear){
  return withEstimatedDriverSalaries(withOpeningTeamBudgets(gs,yearInput),yearInput);
}
