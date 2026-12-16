// Real-data playtest of the weekend systems on the 1980 Season Pack (Renault):
// private testing before the first Grand Prix, practice and qualifying with
// and without it, the race, then parc fermé on the same field played as 2005
// (trims, breaking it for a pit-lane start, the race), with Save/Load.
// Slow (several minutes): run with node --test tests/weekendSystems.real.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

test("weekend systems on the real 1980 pack: private testing and parc fermé",{timeout:1_800_000},async()=>{
const R=new URL("../src/",import.meta.url).href;
const { isRaceDriverContract } = await import(R+"domain/contractRoles.js");
const W = await import(R+"engine/RaceWeekendEngine.js");
const { buildRaceWeekendInput } = await import(R+"race2/adapters/GameStateInputAdapter.js");
const { createRaceState } = await import(R+"race2/core/RaceState.js");
const { startRaceState } = await import(R+"race2/core/RaceSimulation.js");
const { runFastRaceToEnd } = await import(R+"race2/core/RaceRunner.js");
const { attachCanonicalRaceRuntime } = await import(R+"race2/runtime/RaceRuntime.js");
const { prepareGameStateForSave, extractGameStateFromStoredSave } = await import(R+"core/saveSafety.js");
const PT = await import(R+"domain/privateTesting.js");
const PF = await import(R+"domain/parcFerme.js");
const { technicalKnowledgeSnapshot } = await import(R+"domain/technicalKnowledge.js");

const pack=JSON.parse(await fs.readFile(new URL("../public/data/seasons/1980/season.json",import.meta.url),"utf8"));
const state=pack.state;
const renault=state.teams.find(t=>String(t.team_name).toLowerCase()==="renault");
const TID=String(renault.team_id);
const seats=(state.contracts||[]).filter(isRaceDriverContract);
const garageByTeam={};
for(const team of state.teams){const id=String(team.team_id);garageByTeam[id]={cars:seats.filter(s=>String(s.team_id)===id).slice(0,2).map((s,i)=>({id:id===TID?`car_${i+1}`:`${id}_race_${i+1}`,kind:"race",driver_id:s.driver_id,componentCondition:{engine:100,suspension:100}}))};}
const gp=state.calendar[0];
const minus=(iso,d)=>new Date(Date.parse(iso+"T00:00:00Z")-d*864e5).toISOString().slice(0,10);
const raceDay=String(gp.race_date??gp.dateISO??gp.date).slice(0,10);
const name=(id)=>state.drivers.find(d=>String(d.driver_id)===String(id))?.display_name||id;
const base=(year=1980)=>({
  ...state,activeYear:year,currentRound:0,currentDateISO:minus(raceDay,10),
  saveMeta:{schemaVersion:2,seed:"playtest-renault"},team:renault,
  driverAttributes:{},driverAvailability:{},medicalHistory:[],temporaryDriverAssignments:[],
  standings:{drivers:[],teams:[]},results:[],inbox:[],financeLog:[],
  finances:{balance:10_000_000,budget:10_000_000,season_spend:0,season_income:0},
  settings:{gameplay:{enableInjuryRandomEvents:false,enableFatalities:false}},
  garage:garageByTeam[TID],
  aiTechnicalWorld:{teams:Object.fromEntries(state.teams.filter(t=>String(t.team_id)!==TID).map(t=>[String(t.team_id),{garage:garageByTeam[String(t.team_id)]}]))},
});
const roundTrip=(s)=>extractGameStateFromStoredSave(JSON.parse(JSON.stringify(prepareGameStateForSave(s))));
const out={};

// ---------------------------------------------------------------- testing --
let gs=base();
const avail=PT.privateTestAvailability(gs,{days:3});
out.testing_before={date:gs.currentDateISO,allowed:avail.allowed,reason:avail.reason,cost:avail.cost,drivers:PT.testDriverOptions(gs).map(d=>`${d.name} (${d.role})`)};
const chassis0=technicalKnowledgeSnapshot(gs,{teamId:TID}).areas.chassis.level;
const t=PT.runPrivateTest(gs,{trackId:PT.gpTrackId(gp),programmeId:"setup",days:3});
const tested=t.gameState;
out.test_report=t.report;
out.after_test={balance:tested.finances.balance,financeLog:tested.financeLog[0],chassis:[chassis0,technicalKnowledgeSnapshot(tested,{teamId:TID}).areas.chassis.level],
  second_test:PT.privateTestAvailability(tested,{days:1}).reason};
const reloaded=roundTrip(tested);
out.testing_survives_save=JSON.stringify(reloaded.privateTesting)===JSON.stringify(tested.privateTesting);

// ------------------------------------------- weekend: practice + qualifying --
function weekendTo(gsIn,{trim=null}={}){
  let s={...gsIn,currentDateISO:minus(raceDay,2)};
  s=W.createRaceWeekendState(s,{roundIndex:0,gp,engineVersion:"rw2"});
  const mine=s.raceWeekendState.entrants.filter(e=>String(e.team_id)===TID).map(e=>String(e.driver_id));
  if(trim)for(const d of mine)s=PF.setSetupTrim(s,{driverId:d,trim});
  const blocked=PT.privateTestAvailability(s,{days:1}).reason;
  s=W.completePracticeSession(s,{gp});
  const practice=s.raceWeekendState.practice.results.filter(r=>String(r.team_id)===TID).map(r=>({driver:name(r.driver_id),knowledge:r.setup_knowledge,quality:r.setup_quality}));
  for(let i=0;i<8&&s.raceWeekendState.phase!=="grid_ready";i++){
    s={...s,currentDateISO:s.raceWeekendState.raceDate};
    s=W.continueRaceWeekendSession(s);
    if(s.raceWeekendState.phase==="qualifying")s=W.completeQualifyingSession(s,{gp});
  }
  const grid=s.raceWeekendState.startingGrid.rows;
  return {s,mine,blocked,practice,grid:mine.map(d=>({driver:name(d),grid:grid.find(r=>String(r.driver_id)===d)?.grid}))};
}
const fresh=weekendTo(base());
const afterTest=weekendTo(tested);
out.practice_without_test=fresh.practice;
out.practice_with_test=afterTest.practice;
out.test_blocked_during_weekend=afterTest.blocked;
out.grid_without_test=fresh.grid;
out.grid_with_test=afterTest.grid;

// ----------------------------------------------- race and results (1980) --
async function race(s){
  s={...s,currentDateISO:s.raceWeekendState.raceDate};
  s=W.continueRaceWeekendSession(s);
  const input=buildRaceWeekendInput(s,{gp});
  const fin=runFastRaceToEnd(startRaceState(createRaceState(input)),{maxSteps:200000});
  s=attachCanonicalRaceRuntime(s,{version:1,state:fin,accumulatorMs:0});
  s=await W.completeRaceSession(s,{gp});
  const cls=s.results.at(-1).classification;
  return {s,input,cls};
}
const r1980=await race(afterTest.s);
out.race_1980=afterTest.mine.map(d=>{const r=r1980.cls.find(c=>String(c.driver_id)===d);return {driver:name(d),pos:r?.position,status:r?.status};});
out.no_parc_ferme_in_1980=PF.setSetupTrim(afterTest.s,{driverId:afterTest.mine[0],trim:"race"})===afterTest.s;

// -------------------------------------- parc fermé, the same field as 2005 --
const y=2005;
const bal=weekendTo(base(y));
const qtrim=weekendTo(base(y),{trim:"qualifying"});
const rtrim=weekendTo(base(y),{trim:"race"});
out.pf_grid_balanced=bal.grid;
out.pf_grid_qualifying_trim=qtrim.grid;
out.pf_grid_race_trim=rtrim.grid;
// Break parc fermé with the first car, after qualifying.
const d0=qtrim.mine[0];
let broken=PF.setSetupTrim(qtrim.s,{driverId:d0,trim:"race"});
const brokenGrid=broken.raceWeekendState.startingGrid.rows;
out.pf_broken={driver:name(d0),status:PF.parcFermeStatus(broken,d0),grid_row:brokenGrid.find(r=>String(r.driver_id)===d0),grid_size:brokenGrid.length,
  others_shifted:brokenGrid.slice(0,3).map(r=>`${r.grid}:${name(r.driver_id)}`)};
broken=roundTrip(broken);
out.pf_survives_save=Boolean(broken.raceWeekendState.setup_trims?.[d0]?.race==="race"&&broken.raceWeekendState.startingGrid.rows.at(-1).pit_lane_start);
const r2005=await race(broken);
const inputCar=r2005.input.cars.find(c=>c.driverId===d0);
out.pf_race={driver:name(d0),start_grid:r2005.input.startingGrid.find(r=>String(r.driver_id)===d0)?.grid,
  finish:r2005.cls.find(c=>String(c.driver_id)===d0)?.position,status:r2005.cls.find(c=>String(c.driver_id)===d0)?.status,
  race_perf:inputCar?.performance?.race,classified:r2005.cls.length,phase:r2005.s.raceWeekendState.phase};
console.log("WEEKEND_SYSTEMS_PLAYTEST="+JSON.stringify(out));

  // Private testing
  assert.equal(out.testing_before.allowed,true);
  assert.equal(out.test_report.ok,true);
  assert.ok(out.test_report.track_knowledge_after>out.test_report.track_knowledge_before);
  assert.equal(out.after_test.balance,10_000_000-out.test_report.cost-out.test_report.repair_cost);
  assert.equal(out.after_test.financeLog.category,"Testing");
  assert.ok(out.after_test.chassis[1]>out.after_test.chassis[0]);
  assert.ok(out.after_test.second_test,"the gap's three days are used");
  assert.equal(out.testing_survives_save,true);
  assert.equal(out.test_blocked_during_weekend,"Not during a race weekend.");
  out.practice_with_test.forEach((row,index)=>{
    assert.ok(row.knowledge>out.practice_without_test[index].knowledge,"testing raises practice knowledge");
  });
  assert.ok(out.race_1980.every((row)=>Number.isFinite(row.pos)));
  // Parc fermé
  assert.equal(out.no_parc_ferme_in_1980,true);
  const sum=(rows)=>rows.reduce((total,row)=>total+row.grid,0);
  assert.ok(sum(out.pf_grid_qualifying_trim)<=sum(out.pf_grid_balanced),"a qualifying trim does not start further back");
  assert.ok(sum(out.pf_grid_race_trim)>=sum(out.pf_grid_balanced),"a race trim does not start further forward");
  assert.equal(out.pf_broken.status.pit_lane_start,true);
  assert.equal(out.pf_broken.grid_row.grid,out.pf_broken.grid_size);
  assert.equal(out.pf_survives_save,true);
  assert.equal(out.pf_race.start_grid,out.pf_broken.grid_size);
  assert.equal(out.pf_race.phase,"results");
});
