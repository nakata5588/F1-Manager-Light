// src/domain/hallOfFame.js
// All-time records and the Hall of Fame of a career, next to the historical
// champions.
//
// Totals join two sources, the same split as championshipHistory:
//   - seasons before careerMeta.sourceSeason: the historical results cache
//     (dbDriverHistory, one row per driver, team and season) and the real
//     championships (dbHistoricalChampionships);
//   - played seasons: Save World race results (gs.results, the current
//     season included) and the archived standings (gs.historySeasons).
// A title counts only once its season is over (archived, or every round of
// the current season raced).
//
// Records: drivers (titles, wins, podiums, poles, fastest laps, starts),
// constructors (titles, wins, podiums, poles, races) and single seasons
// (most wins and poles in a season). Each record knows its holder when the
// career started, so a record broken in the career is marked.
//
// Hall of Fame: a driver goes in once retired with a score of at least
// HALL_OF_FAME_THRESHOLD = titles x 12 + wins x 1.5 + podiums x 0.4 +
// poles x 0.5 (every World Champion of the real history qualifies, and big
// winners without a title such as Moss). Retired means the driver's status is
// retired (inducted the next season) or two seasons without an F1 start.
// Members inducted before the career started are the historical class; the
// rest were inducted during the career and get a mail at the season change.

import { isDriverContract } from "./contractRoles.js";
import { contractActiveForYear } from "./liveContracts.js";

const rows=(value)=>Array.isArray(value)?value:[];
const unbox=(value)=>{
  if(value&&typeof value==="object"&&!Array.isArray(value)){
    if(value.result!==undefined&&value.result!==null&&value.result!=="")return unbox(value.result);
    if(value.value!==undefined&&value.value!==null&&value.value!=="")return unbox(value.value);
  }
  return value;
};
const str=(value)=>String(unbox(value)??"").trim();
const num=(value,fallback=0)=>{
  const raw=unbox(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const driverIdOf=(row)=>str(row?.driver_id??row?.driverId);
const teamIdOf=(row)=>str(row?.team_id??row?.constructor_id);
const nameKey=(value)=>str(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]/g,"");

export const HALL_OF_FAME_THRESHOLD=25;
export const HALL_OF_FAME_WEIGHTS=Object.freeze({titles:12,wins:1.5,podiums:0.4,poles:0.5});
const CONSTRUCTORS_FIRST_YEAR=1958;
const NOT_STARTED=/^(dnq|dnpq|dns|dsq?_?q|withdrawn|wd|not.?started)$/i;

export const DRIVER_RECORDS=Object.freeze([
  {key:"titles",label:"World Championships"},
  {key:"wins",label:"Race wins"},
  {key:"podiums",label:"Podiums"},
  {key:"poles",label:"Pole positions"},
  {key:"fastest_laps",label:"Fastest laps"},
  {key:"starts",label:"Race starts"},
]);
export const TEAM_RECORDS=Object.freeze([
  {key:"titles",label:"Constructors' Championships"},
  {key:"wins",label:"Race wins"},
  {key:"podiums",label:"Podiums"},
  {key:"poles",label:"Pole positions"},
  {key:"races",label:"Grands Prix"},
]);
export const SEASON_RECORDS=Object.freeze([
  {key:"driver_wins",label:"Most wins in a season",kind:"driver",stat:"wins"},
  {key:"driver_poles",label:"Most poles in a season",kind:"driver",stat:"poles"},
  {key:"team_wins",label:"Most team wins in a season",kind:"team",stat:"wins"},
]);
const STATS=["starts","wins","podiums","poles","fastest_laps","points","titles","races"];

export function careerSourceSeason(gs){
  const source=num(gs?.careerMeta?.sourceSeason,NaN);
  if(Number.isFinite(source))return source;
  const active=num(gs?.activeYear,NaN);
  return Number.isFinite(active)?active:Infinity;
}

function activeYearOf(gs){
  return num(gs?.activeYear,num(str(gs?.currentDateISO).slice(0,4),careerSourceSeason(gs)));
}

function resultYear(race){
  return num(race?.year??race?.season_year,num(str(race?.dateISO??race?.date).slice(0,4),NaN));
}

function lookups(gs){
  const drivers=new Map();
  for(const row of [...rows(gs?.dbDrivers),...rows(gs?.drivers)]){
    const id=driverIdOf(row)||str(row?.id);
    if(id)drivers.set(id,{...(drivers.get(id)||{}),...row});
  }
  const teams=new Map();
  for(const row of [...rows(gs?.dbTeams),...rows(gs?.teams)]){
    const id=teamIdOf(row)||str(row?.id);
    if(id)teams.set(id,{...(teams.get(id)||{}),...row});
  }
  const teamByName=new Map();
  for(const [id,team] of teams){
    const key=nameKey(team?.team_name??team?.name);
    if(key&&!teamByName.has(key))teamByName.set(key,id);
  }
  return {drivers,teams,teamByName};
}

function blank(id){
  const row={id,name:"",first_year:null,last_year:null,title_years:[],career:{},seasons:new Map(),teams:new Map()};
  for(const key of STATS){row[key]=0;row.career[key]=0;}
  return row;
}

function entry(map,id){
  if(!map.has(id))map.set(id,blank(id));
  return map.get(id);
}

function season(record,year){
  if(!record.seasons.has(year))record.seasons.set(year,{year,wins:0,poles:0,podiums:0,starts:0,points:0});
  return record.seasons.get(year);
}

function add(record,stats,{year,career=false,teamId=null}={}){
  for(const [key,value] of Object.entries(stats)){
    if(!value)continue;
    record[key]+=value;
    if(career)record.career[key]+=value;
  }
  if(Number.isFinite(year)){
    record.first_year=record.first_year==null?year:Math.min(record.first_year,year);
    record.last_year=record.last_year==null?year:Math.max(record.last_year,year);
    const s=season(record,year);
    for(const key of ["wins","poles","podiums","starts","points"])s[key]+=num(stats[key],0);
  }
  if(teamId)record.teams.set(teamId,(record.teams.get(teamId)||0)+num(stats.starts??stats.races,0));
}

function seasonOver(gs,year){
  const active=activeYearOf(gs);
  if(year<active)return true;
  if(rows(gs?.historySeasons).some((row)=>num(row?.year,NaN)===year))return true;
  if(year!==active)return false;
  const rounds=rows(gs?.calendar).length;
  const raced=rows(gs?.results).filter((race)=>resultYear(race)===year).length;
  return rounds>0&&raced>=rounds;
}

// The pole sitter of a race: qualifying P1, else the grid's P1 (a result with
// only a grid, such as an archived historical race).
function poleSitter(race){
  const qualifying=rows(race?.qualifying).slice().sort((a,b)=>num(a?.position,999)-num(b?.position,999))[0];
  if(qualifying)return {driver_id:driverIdOf(qualifying),team_id:teamIdOf(qualifying)};
  const grid=rows(race?.startingGrid).find((row)=>num(row?.qualifying_position??row?.grid,0)===1)
    ||rows(race?.classification).find((row)=>num(row?.grid,0)===1);
  return grid?{driver_id:driverIdOf(grid),team_id:teamIdOf(grid)}:null;
}

function sortedStandings(list){
  return rows(list).slice().sort((a,b)=>num(a?.position,999)-num(b?.position,999)||num(b?.points,0)-num(a?.points,0));
}

/** Champions by year: the real championships before the career, the archived (or finished) seasons after. */
export function championsByYear(gs){
  const source=careerSourceSeason(gs);
  const {teams,teamByName}=lookups(gs);
  const out=new Map();
  const historical=gs?.dbHistoricalChampionships||{};
  for(const row of rows(historical.drivers)){
    const year=num(row?.year,NaN);
    if(!(year<source)||num(row?.position,0)!==1)continue;
    out.set(year,{...(out.get(year)||{year}),driver_id:driverIdOf(row),driver_name:str(row?.driver_name),source:"historical"});
  }
  for(const row of rows(historical.constructors)){
    const year=num(row?.year,NaN);
    if(!(year<source)||year<CONSTRUCTORS_FIRST_YEAR||num(row?.position,0)!==1)continue;
    let id=teamIdOf(row);
    if(!teams.has(id))id=teamByName.get(nameKey(row?.constructor_name))||id;
    out.set(year,{...(out.get(year)||{year}),team_id:id,team_name:str(row?.constructor_name),source:"historical"});
  }
  const archived=new Map(rows(gs?.historySeasons).map((row)=>[num(row?.year,NaN),row]));
  const active=activeYearOf(gs);
  if(!archived.has(active)&&active>=source&&seasonOver(gs,active))archived.set(active,{year:active,standings:gs?.standings});
  for(const [year,archive] of archived){
    if(!Number.isFinite(year)||year<source)continue;
    const driver=sortedStandings(archive?.standings?.drivers)[0];
    const team=sortedStandings(archive?.standings?.teams??archive?.standings?.constructors)[0];
    out.set(year,{
      year,
      driver_id:driver?driverIdOf(driver):null,
      driver_name:str(driver?.driver_name??driver?.name),
      driver_team_id:driver?teamIdOf(driver):null,
      team_id:team&&year>=CONSTRUCTORS_FIRST_YEAR?teamIdOf(team):null,
      team_name:str(team?.team_name??team?.name),
      source:"save_world",
    });
  }
  return [...out.values()].sort((a,b)=>a.year-b.year);
}

/**
 * Driver and constructor totals over the whole history of the career world.
 * Each row has the totals, `career` (the part earned in played seasons),
 * first and last F1 season, title years and per-season numbers.
 */
export function careerTotals(gs){
  const source=careerSourceSeason(gs);
  const look=lookups(gs);
  const drivers=new Map();
  const teams=new Map();

  // Historical seasons.
  const history=rows(gs?.dbDriverHistory).length?gs.dbDriverHistory:rows(gs?.driverHistory);
  const teamSeason=new Map();
  for(const row of history){
    const year=num(row?.year,NaN);
    const series=str(row?.series_division??row?.series??"F1").toUpperCase();
    if(!(year<source)||(series&&series!=="F1"))continue;
    const id=driverIdOf(row);
    const teamId=teamIdOf(row);
    const stats={
      starts:num(row?.starts??row?.races,0),
      wins:num(row?.wins,0),
      podiums:num(row?.podiums,0),
      poles:num(row?.poles,0),
      fastest_laps:num(row?.fastest_laps,0),
      points:num(row?.points,0),
    };
    if(id){
      const record=entry(drivers,id);
      if(!record.name)record.name=str(row?.driver_name);
      add(record,stats,{year,teamId});
    }
    if(teamId){
      const key=`${teamId}|${year}`;
      const agg=teamSeason.get(key)||{teamId,year,name:str(row?.team_name),races:0,wins:0,podiums:0,poles:0,points:0};
      agg.races=Math.max(agg.races,num(row?.races??row?.starts,0));
      agg.wins+=stats.wins;agg.podiums+=stats.podiums;agg.poles+=stats.poles;agg.points+=stats.points;
      teamSeason.set(key,agg);
    }
  }
  for(const agg of teamSeason.values()){
    const record=entry(teams,agg.teamId);
    if(!record.name)record.name=agg.name;
    add(record,{races:agg.races,wins:agg.wins,podiums:agg.podiums,poles:agg.poles,points:agg.points},{year:agg.year});
  }

  // Played seasons.
  for(const race of rows(gs?.results)){
    const year=resultYear(race);
    if(!(year>=source))continue;
    const poleDriver=poleSitter(race)?.driver_id||"";
    const teamsInRace=new Set();
    for(const row of rows(race?.classification)){
      const id=driverIdOf(row);
      if(!id||NOT_STARTED.test(str(row?.status)))continue;
      const position=num(row?.position,999);
      const classified=!row?.retired;
      const teamId=teamIdOf(row);
      const stats={
        starts:1,
        wins:classified&&position===1?1:0,
        podiums:classified&&position<=3?1:0,
        poles:id===poleDriver?1:0,
        fastest_laps:row?.fastest_lap?1:0,
        points:num(row?.points,0),
      };
      const record=entry(drivers,id);
      add(record,stats,{year,career:true,teamId});
      if(teamId){
        const team=entry(teams,teamId);
        const teamStats={wins:stats.wins,podiums:stats.podiums,poles:stats.poles,points:num(row?.constructor_points??row?.points,0)};
        if(!teamsInRace.has(teamId)){teamsInRace.add(teamId);teamStats.races=1;}
        add(team,teamStats,{year,career:true});
      }
    }
  }

  // Titles.
  for(const champion of championsByYear(gs)){
    const career=champion.source==="save_world";
    if(champion.driver_id){
      const record=entry(drivers,champion.driver_id);
      if(!record.name)record.name=champion.driver_name;
      record.titles+=1;
      if(career)record.career.titles+=1;
      record.title_years.push(champion.year);
    }
    if(champion.team_id){
      const record=entry(teams,champion.team_id);
      if(!record.name)record.name=champion.team_name;
      record.titles+=1;
      if(career)record.career.titles+=1;
      record.title_years.push(champion.year);
    }
  }

  // Display names from the world's entities.
  for(const [id,record] of drivers){
    const d=look.drivers.get(id);
    record.name=str(d?.display_name??d?.driver_name??d?.name)||record.name||id;
    record.status=str(d?.status).toLowerCase()||null;
  }
  for(const [id,record] of teams){
    const t=look.teams.get(id);
    record.name=str(t?.team_name??t?.name)||record.name||id;
  }
  const year=activeYearOf(gs);
  const contracted=new Set(rows(gs?.contracts)
    .filter((row)=>isDriverContract(row)&&contractActiveForYear(row,year))
    .map(driverIdOf)
    .filter(Boolean));
  for(const [id,record] of drivers)record.contracted=contracted.has(id);
  return {drivers,teams,source_season:source,active_year:year};
}

function plain(record,key){
  return {
    id:record.id,
    name:record.name,
    value:record[key],
    career_value:record.career[key],
    first_year:record.first_year,
    last_year:record.last_year,
  };
}

function ranking(map,key,limit){
  return [...map.values()]
    .filter((record)=>record[key]>0)
    .sort((a,b)=>b[key]-a[key]||a.name.localeCompare(b.name))
    .slice(0,limit)
    .map((record)=>plain(record,key));
}

function holderBefore(map,key){
  let best=null;
  for(const record of map.values()){
    const value=record[key]-record.career[key];
    if(value>0&&(!best||value>best.value))best={id:record.id,name:record.name,value};
  }
  return best;
}

function activeIds(totals){
  const year=totals.active_year;
  const out=new Set();
  for(const [id,record] of totals.drivers){
    if(record.contracted||(record.last_year!=null&&record.last_year>=year-1&&!["retired","deceased"].includes(record.status)))out.add(id);
  }
  return out;
}

function seasonBest(map,stat,limit,sourceSeason){
  const list=[];
  for(const record of map.values()){
    for(const s of record.seasons.values()){
      if(s[stat]>0)list.push({id:record.id,name:record.name,year:s.year,value:s[stat],career:s.year>=sourceSeason});
    }
  }
  return list.sort((a,b)=>b.value-a.value||a.year-b.year).slice(0,limit);
}

/**
 * All-time records: for each category the top `limit`, the holder now, the
 * holder when the career started, and whether the record changed hands
 * (or grew) during the career.
 */
export function allTimeRecords(gs,{limit=10,totals=careerTotals(gs)}={}){
  const active=activeIds(totals);
  const build=(map,defs,kind)=>defs.map((def)=>{
    const top=ranking(map,def.key,limit).map((row)=>({...row,active:kind==="driver"&&active.has(row.id)}));
    const holder=top[0]||null;
    const before=holderBefore(map,def.key);
    return {
      ...def,
      kind,
      top,
      holder,
      holder_at_start:before,
      broken_in_career:Boolean(holder&&holder.career_value>0&&(!before||holder.value>before.value)),
    };
  });
  const seasons=SEASON_RECORDS.map((def)=>{
    const map=def.kind==="driver"?totals.drivers:totals.teams;
    const top=seasonBest(map,def.stat,limit,totals.source_season);
    const historical=top.filter((row)=>!row.career)[0]||null;
    return {...def,top,holder:top[0]||null,holder_at_start:historical,
      broken_in_career:Boolean(top[0]?.career&&(!historical||top[0].value>historical.value))};
  });
  return {
    drivers:build(totals.drivers,DRIVER_RECORDS,"driver"),
    teams:build(totals.teams,TEAM_RECORDS,"team"),
    seasons,
    source_season:totals.source_season,
    active_year:totals.active_year,
  };
}

/** Hall of Fame score of a driver's totals. */
export function hallOfFameScore(record){
  const w=HALL_OF_FAME_WEIGHTS;
  return Math.round((num(record?.titles)*w.titles+num(record?.wins)*w.wins+num(record?.podiums)*w.podiums+num(record?.poles)*w.poles)*10)/10;
}

/** The season a driver enters the Hall of Fame, or null while active or below the threshold. */
export function inductionYear(record,activeYear){
  if(!record||record.last_year==null)return null;
  if(record.contracted)return null;
  if(hallOfFameScore(record)<HALL_OF_FAME_THRESHOLD)return null;
  const retired=["retired","deceased"].includes(str(record?.status).toLowerCase());
  const year=record.last_year+(retired?1:2);
  return year<=activeYear?year:null;
}

/**
 * Hall of Fame members, best score first. `inducted_in_career` marks the
 * members who entered during the played seasons (after the source season).
 */
export function hallOfFameMembers(gs,{totals=careerTotals(gs)}={}){
  const out=[];
  for(const record of totals.drivers.values()){
    const year=inductionYear(record,totals.active_year);
    if(year==null)continue;
    const team=[...record.teams.entries()].sort((a,b)=>b[1]-a[1])[0]?.[0]||null;
    out.push({
      id:record.id,
      name:record.name,
      score:hallOfFameScore(record),
      inducted:year,
      inducted_in_career:year>totals.source_season,
      titles:record.titles,
      title_years:record.title_years.slice().sort((a,b)=>a-b),
      wins:record.wins,
      podiums:record.podiums,
      poles:record.poles,
      starts:record.starts,
      first_year:record.first_year,
      last_year:record.last_year,
      career_wins:record.career.wins,
      career_titles:record.career.titles,
      main_team_id:team,
    });
  }
  return out.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
}

/** Members inducted in one season (the class announced when that season starts). */
export function hallOfFameClass(gs,year,options={}){
  const y=num(year,NaN);
  return hallOfFameMembers(gs,options).filter((row)=>row.inducted===y);
}

/**
 * Drivers still racing (or retired too recently) who already have a Hall of
 * Fame score: the ones on their way in.
 */
export function hallOfFameContenders(gs,{limit=8,totals=careerTotals(gs)}={}){
  const out=[];
  for(const record of totals.drivers.values()){
    if(inductionYear(record,totals.active_year)!=null)continue;
    if(record.last_year==null||(record.last_year<totals.active_year-1&&!record.contracted))continue;
    const score=hallOfFameScore(record);
    if(score<=0)continue;
    out.push({id:record.id,name:record.name,score,eligible:score>=HALL_OF_FAME_THRESHOLD,titles:record.titles,wins:record.wins,podiums:record.podiums,poles:record.poles});
  }
  return out.sort((a,b)=>b.score-a.score).slice(0,limit);
}

/**
 * The player's career: one row per played season with the team run (from the
 * archive, then the current team) and its results, plus totals and titles.
 */
export function playerCareerSummary(gs){
  const source=careerSourceSeason(gs);
  const active=activeYearOf(gs);
  const look=lookups(gs);
  const teamFor=new Map();
  for(const archive of rows(gs?.historySeasons)){
    const year=num(archive?.year,NaN);
    if(Number.isFinite(year)&&year>=source)teamFor.set(year,str(archive?.team_id));
  }
  teamFor.set(active,str(gs?.team?.team_id??gs?.team?.id));
  const champions=new Map(championsByYear(gs).map((row)=>[row.year,row]));
  const seasons=[];
  for(const year of [...teamFor.keys()].filter((y)=>y>=source).sort((a,b)=>a-b)){
    const teamId=teamFor.get(year);
    if(!teamId)continue;
    const row={year,team_id:teamId,team_name:str(look.teams.get(teamId)?.team_name)||teamId,
      races:0,wins:0,podiums:0,poles:0,points:0,position:null,constructors_title:false,drivers_title:null,complete:seasonOver(gs,year)};
    const driversOfTeam=new Set();
    for(const race of rows(gs?.results).filter((r)=>resultYear(r)===year)){
      const pole=poleSitter(race);
      let raced=false;
      for(const c of rows(race?.classification)){
        if(teamIdOf(c)!==teamId||NOT_STARTED.test(str(c?.status)))continue;
        raced=true;
        driversOfTeam.add(driverIdOf(c));
        const position=num(c?.position,999);
        if(!c?.retired&&position===1)row.wins+=1;
        if(!c?.retired&&position<=3)row.podiums+=1;
        row.points+=num(c?.constructor_points??c?.points,0);
      }
      if(pole&&pole.team_id===teamId)row.poles+=1;
      if(raced)row.races+=1;
    }
    const archive=rows(gs?.historySeasons).find((a)=>num(a?.year,NaN)===year);
    const standings=archive?.standings??(year===active?gs?.standings:null);
    const teamsTable=sortedStandings(standings?.teams??standings?.constructors);
    const index=teamsTable.findIndex((t)=>teamIdOf(t)===teamId);
    if(index>=0)row.position=num(teamsTable[index]?.position,index+1)||index+1;
    const champion=champions.get(year);
    if(champion?.team_id===teamId)row.constructors_title=true;
    if(champion?.driver_id&&(champion.driver_team_id===teamId||driversOfTeam.has(champion.driver_id))){
      row.drivers_title=champion.driver_name||champion.driver_id;
    }
    seasons.push(row);
  }
  const totals=seasons.reduce((acc,s)=>({
    seasons:acc.seasons+1,
    races:acc.races+s.races,
    wins:acc.wins+s.wins,
    podiums:acc.podiums+s.podiums,
    poles:acc.poles+s.poles,
    constructors_titles:acc.constructors_titles+(s.constructors_title?1:0),
    drivers_titles:acc.drivers_titles+(s.drivers_title?1:0),
  }),{seasons:0,races:0,wins:0,podiums:0,poles:0,constructors_titles:0,drivers_titles:0});
  const positions=seasons.filter((s)=>s.complete&&s.position).map((s)=>s.position);
  return {
    manager:str(gs?.manager?.display_name??gs?.manager?.name)||null,
    source_season:source,
    seasons,
    totals:{...totals,best_position:positions.length?Math.min(...positions):null},
  };
}
