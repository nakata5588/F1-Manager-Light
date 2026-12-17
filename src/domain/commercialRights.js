// src/domain/commercialRights.js
// TV and commercial rights. From 1981 (the first Concorde Agreement) the
// commercial rights money is shared out by the constructors' position of the
// season before and paid through the year, so a bad season costs the team
// money in the next one. Before 1981 there were no shared TV rights: the
// constructors' prize fund is paid at the end of the season.
//
// The money is the same constructors' fund (seasonRules finance: prize fund
// top and last, geometric between them), so the economy keeps its scale:
//   up to 1979   season-end prize fund for the position just achieved
//   from 1981    monthly instalments in season Y for the position in Y-1
// The 1980 position is the first paid as commercial rights (in 1981), so no
// position is paid twice.
// A team that was not classified the season before (a new entrant) gets half
// of the last place's share.
//
// The previous position comes from the played Save World season when there
// is one (gs.historySeasons), otherwise from the real championship
// (dbHistoricalChampionships), which is how a career's first season is paid.
// A team renamed or taken over for this season (Brawn -> Mercedes in 2010,
// Jaguar -> Red Bull in 2005, Toro Rosso -> AlphaTauri in 2020, from
// team_lineage_history) is paid for its predecessor's position.

import { seasonFinancialRules } from "./seasonRules.js";

const text=(value)=>String(value??"");
const unwrap=(value)=>(value&&typeof value==="object"&&"result" in value)?value.result:value;
const num=(value,fallback=0)=>{
  const raw=unwrap(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const rows=(value)=>Array.isArray(value)?value:[];
const teamIdOf=(row)=>text(unwrap(row?.team_id??row?.constructor_id??row?.id));

export const COMMERCIAL_RIGHTS_FIRST_YEAR=1981;
export const NEW_ENTRANT_SHARE=0.5;

/** Whether the season pays shared commercial rights (instead of the season-end fund). */
export function commercialRightsApply(yearInput){
  return num(yearInput,0)>=COMMERCIAL_RIGHTS_FIRST_YEAR;
}

/** Share of the constructors' fund for a position: geometric from top to last. */
export function constructorsFundShare(gs,year,position,fieldSize){
  const rule=seasonFinancialRules(gs,year);
  const top=num(rule?.prize_fund_top,0);
  const last=Math.min(top,num(rule?.prize_fund_last,0));
  const size=Math.max(1,Math.round(num(fieldSize,1)));
  const pos=Math.max(1,Math.min(size,Math.round(num(position,size))));
  if(size===1)return Math.round(top);
  const ratio=Math.pow(Math.max(1,last)/Math.max(1,top),(pos-1)/(size-1));
  return Math.round(top*ratio/1000)*1000;
}

function sortedStandings(list){
  return rows(list)
    .filter((row)=>teamIdOf(row))
    .slice()
    .sort((a,b)=>num(a?.position,999)-num(b?.position,999)||num(b?.points,0)-num(a?.points,0));
}

/**
 * Final constructors' standings of a season: the played Save World season
 * when it is archived, otherwise the real championship.
 */
export function constructorsStandingsForSeason(gs,yearInput){
  const year=num(yearInput,NaN);
  if(!Number.isFinite(year))return {rows:[],source:null};
  const archive=rows(gs?.historySeasons).find((row)=>num(row?.year,NaN)===year);
  const played=sortedStandings(archive?.standings?.teams??archive?.standings?.constructors);
  if(played.length)return {rows:played,source:"save_world"};
  const historical=sortedStandings(rows(gs?.dbHistoricalChampionships?.constructors)
    .filter((row)=>num(row?.year,NaN)===year));
  if(historical.length)return {rows:historical,source:"historical"};
  return {rows:[],source:null};
}

const nameKey=(value)=>text(unwrap(value)).toLowerCase().replace(/[^a-z0-9]/g,"");

// A team's row in a standings table: by id, or by name for the few historical
// constructors whose id is not the game's team id (such as Lotus in 1980).
function standingIndex(gs,list,teamId){
  const byId=list.findIndex((row)=>teamIdOf(row)===teamId);
  if(byId>=0)return byId;
  const team=rows(gs?.teams).find((row)=>teamIdOf(row)===teamId);
  const key=nameKey(team?.team_name??team?.name);
  if(!key)return -1;
  return list.findIndex((row)=>!rows(gs?.teams).some((other)=>teamIdOf(other)===teamIdOf(row))
    &&nameKey(row?.constructor_name??row?.team_name??row?.name)===key);
}

/**
 * Teams this team continues from in `year`: the lineage rows (team_lineage_
 * history) whose successor is the team and that take effect that season.
 */
export function predecessorTeamIds(gs,teamId,yearInput){
  const year=num(yearInput,NaN);
  const id=text(teamId);
  const lineage=rows(gs?.dbTeamLineageHistory).length?gs.dbTeamLineageHistory:rows(gs?.teamLineageHistory);
  return rows(lineage)
    .filter((row)=>text(unwrap(row?.successor_team_id))===id&&num(row?.effective_from_year,NaN)===year)
    .map((row)=>text(unwrap(row?.predecessor_team_id)))
    .filter((value)=>value&&value!==id);
}

/**
 * A team's place in the constructors' standings of `year`, or of the team it
 * continues from in `year + 1` (a rename or takeover). Null when it was not
 * classified.
 */
export function previousSeasonStanding(gs,teamId,yearInput){
  const year=num(yearInput,NaN);
  const standings=constructorsStandingsForSeason(gs,year);
  const fieldSize=standings.rows.length;
  const id=text(teamId);
  const own=standingIndex(gs,standings.rows,id);
  if(own>=0)return {position:own+1,field_size:fieldSize,team_id:id,predecessor_name:null,source:standings.source};
  for(const predecessor of predecessorTeamIds(gs,id,year+1)){
    const index=standings.rows.findIndex((row)=>teamIdOf(row)===predecessor);
    if(index>=0){
      const row=standings.rows[index];
      return {position:index+1,field_size:fieldSize,team_id:predecessor,
        predecessor_name:text(unwrap(row?.constructor_name??row?.team_name??row?.name))||predecessor,source:standings.source};
    }
  }
  return null;
}

/**
 * Commercial rights of a team for a season: the position it is paid for,
 * the annual amount and the monthly instalment. `applies` is false before
 * 1981 (season-end prize fund instead).
 */
export function commercialRightsForSeason(gs,teamId,yearInput=gs?.activeYear){
  const year=num(yearInput,1980);
  const id=text(teamId);
  if(!commercialRightsApply(year)){
    return {applies:false,year,basis_year:null,position:null,field_size:0,annual:0,monthly:0,basis:null,source:null};
  }
  const standings=constructorsStandingsForSeason(gs,year-1);
  const standing=previousSeasonStanding(gs,id,year-1);
  const fieldSize=standings.rows.length||Math.max(1,rows(gs?.teams).length);
  let annual=0;
  let basis="new_entrant";
  let position=null;
  if(standing){
    position=standing.position;
    basis="previous_season";
    annual=constructorsFundShare(gs,year,position,fieldSize);
  }else{
    annual=Math.round(constructorsFundShare(gs,year,fieldSize,fieldSize)*NEW_ENTRANT_SHARE/1000)*1000;
  }
  return {
    applies:true,
    year,
    basis_year:year-1,
    position,
    field_size:fieldSize,
    annual,
    monthly:Math.round(annual/12),
    basis,
    predecessor_name:standing?.predecessor_name??null,
    source:standings.source,
  };
}

/** Text for a ledger line or the Finances page. */
export function commercialRightsLabel(rights){
  if(!rights?.applies)return "";
  return rights.basis==="previous_season"
    ?`P${rights.position} of ${rights.field_size} in ${rights.basis_year}${rights.predecessor_name?` (as ${rights.predecessor_name})`:""}`
    :`New entrant (not classified in ${rights.basis_year})`;
}
