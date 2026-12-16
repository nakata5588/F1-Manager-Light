// src/domain/parcFerme.js
// Parc fermé: from 2003 the car is sealed once qualifying starts, so the
// setup run in qualifying is the setup raced on Sunday. Before 2003 there was
// no parc fermé: teams re-set the car between qualifying and the race (and
// used the Sunday warm-up), so the weekend model needs no compromise there.
//
// Under parc fermé the team chooses a setup trim before qualifying:
//   qualifying  low-fuel, one-lap trim: faster in qualifying, slower in the race
//   balanced    the reference (every AI team, and the calibrated pace model)
//   race        heavy-fuel, long-run trim: slower in qualifying, faster in the race
// The trim is locked for the race. Changing it after qualifying breaks parc
// fermé: the car starts the race from the pit lane, behind the whole grid.
//
// Effects are car rating points added to the qualifying and race
// performance (about 0.08 s a lap per point), the same scale as the setup
// focus earned in practice.

const text=(value)=>String(value??"");
const finite=(value,fallback=NaN)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

export const PARC_FERME_FIRST_YEAR=2003;

export const SETUP_TRIMS=Object.freeze({
  qualifying:Object.freeze({id:"qualifying",label:"Qualifying trim",qualifying:1.5,race:-1.2,
    hint:"Low fuel, one fast lap: a better grid slot, slower over a race distance."}),
  balanced:Object.freeze({id:"balanced",label:"Balanced",qualifying:0,race:0,
    hint:"The usual compromise between one lap and the race."}),
  race:Object.freeze({id:"race",label:"Race trim",qualifying:-1.5,race:1.2,
    hint:"Heavy fuel, long runs: a worse grid slot, faster over a race distance."}),
});
export const DEFAULT_SETUP_TRIM="balanced";

const trimId=(value)=>SETUP_TRIMS[text(value)]?text(value):DEFAULT_SETUP_TRIM;

/** Whether parc fermé applies between qualifying and the race in a season. */
export function parcFermeApplies(yearInput){
  const year=finite(yearInput,NaN);
  return Number.isFinite(year)&&year>=PARC_FERME_FIRST_YEAR;
}

function weekendYear(gs,weekend=gs?.raceWeekendState){
  return finite(weekend?.year,finite(gs?.activeYear,NaN));
}

/** The trims of one car this weekend ({qualifying, race, pit_lane_start}). */
export function carSetupTrims(weekend,driverId){
  const row=weekend?.setup_trims?.[text(driverId)]||null;
  const qualifying=trimId(row?.qualifying);
  const race=trimId(row?.race??qualifying);
  return {qualifying,race,pit_lane_start:qualifying!==race};
}

/**
 * Rating-point offsets of the trim for a car this weekend. Zero outside
 * parc fermé seasons and for cars without a chosen trim (every AI car).
 */
export function setupTrimOffsets(gs,driverId){
  const weekend=gs?.raceWeekendState;
  if(!parcFermeApplies(weekendYear(gs,weekend)))return {qualifying:0,race:0};
  const trims=carSetupTrims(weekend,driverId);
  return {
    qualifying:SETUP_TRIMS[trims.qualifying].qualifying,
    race:SETUP_TRIMS[trims.race].race,
  };
}

/** Whether the setup is still open (no qualifying or pre-qualifying session run). */
export function setupOpenBeforeQualifying(weekend){
  if(!weekend)return false;
  if(!["practice","practice_complete","qualifying"].includes(text(weekend.phase)))return false;
  return !(weekend.sessions||[]).some((row)=>
    ["prequalifying","qualifying"].includes(row?.type)&&row?.status==="completed"
  );
}

/** Drivers who broke parc fermé and start from the pit lane. */
export function pitLaneStarterIds(weekend){
  if(!parcFermeApplies(finite(weekend?.year,NaN)))return [];
  return Object.keys(weekend?.setup_trims||{})
    .filter((driverId)=>carSetupTrims(weekend,driverId).pit_lane_start)
    .sort();
}

/**
 * The starting grid with pit-lane starters moved behind every car on the
 * grid (in their qualifying order), marked `pit_lane_start`.
 */
export function gridWithPitLaneStarts(rows,starterIds=[]){
  const starters=new Set((starterIds||[]).map(text));
  const list=Array.isArray(rows)?rows:[];
  const clean=list.map((row)=>{
    const {pit_lane_start:_drop,...rest}=row||{};
    return rest;
  });
  const onGrid=clean.filter((row)=>!starters.has(text(row?.driver_id)));
  const fromPit=clean.filter((row)=>starters.has(text(row?.driver_id)))
    .map((row)=>({...row,pit_lane_start:true}));
  return [...onGrid,...fromPit].map((row,index)=>({...row,grid:index+1}));
}

/**
 * Sets a player car's trim. Before qualifying it sets both sessions (the
 * trim the car will be sealed with). After qualifying, under parc fermé, it
 * sets the race trim only: anything other than the qualifying trim means a
 * pit-lane start, and going back to it restores the grid slot. Returns gs
 * unchanged when the change is not allowed.
 */
export function setSetupTrim(gs,{driverId,trim}={}){
  const weekend=gs?.raceWeekendState;
  const did=text(driverId);
  if(!weekend||!did||!SETUP_TRIMS[text(trim)])return gs;
  if(!parcFermeApplies(weekendYear(gs,weekend)))return gs;
  const playerTeamId=text(gs?.team?.team_id??gs?.team?.id);
  const entrant=(weekend.entrants||[]).find((row)=>text(row?.driver_id)===did);
  if(!entrant||text(entrant.team_id)!==playerTeamId)return gs;
  const current=carSetupTrims(weekend,did);
  let next=null;
  if(setupOpenBeforeQualifying(weekend)){
    next={qualifying:text(trim),race:text(trim)};
  }else if(text(weekend.phase)==="grid_ready"){
    next={qualifying:current.qualifying,race:text(trim)};
  }else{
    return gs;
  }
  if(next.qualifying===current.qualifying&&next.race===current.race)return gs;
  const setupTrims={...(weekend.setup_trims||{}),[did]:next};
  let nextWeekend={...weekend,setup_trims:setupTrims};
  if(text(weekend.phase)==="grid_ready"){
    nextWeekend=withParcFermeGrid(nextWeekend);
  }
  return {...gs,raceWeekendState:nextWeekend};
}

/**
 * Re-applies the pit-lane starts to the starting grid. The grid is rebuilt
 * from the order without pit-lane starts, so a change can be undone.
 */
export function withParcFermeGrid(weekend){
  const grid=weekend?.startingGrid;
  const rows=Array.isArray(grid?.rows)?grid.rows:Array.isArray(weekend?.grid)?weekend.grid:[];
  if(!rows.length)return weekend;
  const base=Array.isArray(grid?.rows_before_parc_ferme)&&grid.rows_before_parc_ferme.length
    ?grid.rows_before_parc_ferme
    :rows;
  const starters=pitLaneStarterIds(weekend);
  const nextRows=starters.length?gridWithPitLaneStarts(base,starters):base;
  const startingGrid={
    ...(grid||{}),
    rows:nextRows,
    rows_before_parc_ferme:starters.length?base:undefined,
    pit_lane_starts:starters,
  };
  if(!starters.length){
    delete startingGrid.rows_before_parc_ferme;
  }
  return {...weekend,startingGrid,grid:nextRows};
}

/** What the UI shows for a car. */
export function parcFermeStatus(gs,driverId){
  const weekend=gs?.raceWeekendState;
  const applies=parcFermeApplies(weekendYear(gs,weekend));
  const trims=carSetupTrims(weekend,driverId);
  return {
    applies,
    open:applies&&setupOpenBeforeQualifying(weekend),
    sealed:applies&&!setupOpenBeforeQualifying(weekend),
    can_break:applies&&text(weekend?.phase)==="grid_ready",
    qualifying_trim:trims.qualifying,
    race_trim:trims.race,
    pit_lane_start:applies&&trims.pit_lane_start,
  };
}
