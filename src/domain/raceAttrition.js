// src/domain/raceAttrition.js
// Era targets for race attrition, from the historical results archive
// (see scripts/build-era-race-attrition.mjs). A season's rate is the
// average of that year and its neighbours, so one odd season does not
// swing the simulation.
import { ERA_RACE_ATTRITION } from "../data/eraRaceAttrition.js";
import { historicalReliabilityBaseline } from "./carReliability.js";

const byYear=new Map(ERA_RACE_ATTRITION.map((row)=>[row[0],row]));
const firstYear=ERA_RACE_ATTRITION[0]?.[0]??1950;
const lastYear=ERA_RACE_ATTRITION.at(-1)?.[0]??2024;

/** {mechanical, accident, finisherMove} shares per starter for a season, or null. */
export function eraRaceAttrition(yearInput){
  const year=Math.round(Number(yearInput));
  if(!Number.isFinite(year))return null;
  const centre=Math.max(firstYear,Math.min(lastYear,year));
  const rows=[centre-1,centre,centre+1].map((y)=>byYear.get(y)).filter(Boolean);
  if(!rows.length)return null;
  const mean=(index)=>rows.reduce((sum,row)=>sum+row[index],0)/rows.length;
  return {
    year:centre,
    mechanical:Math.round(mean(1)*1000)/1000,
    accident:Math.round(mean(2)*1000)/1000,
    finisherMove:Math.round(mean(3)*100)/100,
  };
}

const seasonCache=new WeakMap();

/** Average baseline reliability (0-1) of the season's teams. */
export function seasonAverageReliability(gs){
  const teams=Array.isArray(gs?.teams)?gs.teams:[];
  if(!teams.length)return null;
  const key=gs?.carStats||gs?.dbCarStats||teams;
  const year=Number(gs?.activeYear);
  let cached=seasonCache.get(key);
  if(cached&&cached.year===year&&cached.count===teams.length)return cached.value;
  const values=teams
    .map((team)=>String(team?.team_id??team?.id??""))
    .filter(Boolean)
    .map((teamId)=>Number(historicalReliabilityBaseline(gs,teamId)?.combined_pct))
    .filter(Number.isFinite);
  const value=values.length?values.reduce((sum,v)=>sum+v,0)/values.length/100:null;
  seasonCache.set(key,{year,count:teams.length,value});
  return value;
}
