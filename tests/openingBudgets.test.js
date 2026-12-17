// Opening economy of a New Game in any year: team budgets on one scale,
// commercial rights through renamed teams, estimated driver salaries and
// engine leases where the historical data has none.
import test from "node:test";
import assert from "node:assert/strict";
import { commercialRightsForSeason, commercialRightsLabel, predecessorTeamIds } from "../src/domain/commercialRights.js";
import {
  NEW_ENTRANT_FACTOR,
  REFERENCE_BUDGET_1980,
  eraMedianBudget,
  resolveOpeningBudget,
  standingBudgetFactor,
  withEstimatedDriverSalaries,
  withOpeningEconomy,
  withOpeningTeamBudgets,
} from "../src/domain/openingBudgets.js";
import { estimatedEngineSupplyCost, teamDriverPayroll, teamEngineSupplyCost, teamStartingBudget } from "../src/domain/teamEconomy.js";
import { financeEraDefaults } from "../src/domain/seasonRules.js";

// A 2010 grid: Brawn became Mercedes, Virgin is new, team_brands has rows for
// 2004 and 2025 only (like the real table).
function world2010(overrides={}){
  return {
    activeYear:2010,
    teams:[
      {team_id:"MER",team_name:"Mercedes"},
      {team_id:"RBR",team_name:"Red Bull"},
      {team_id:"WIL",team_name:"Williams"},
      {team_id:"VIR",team_name:"Virgin"},
    ],
    dbTeamBrands:[
      {team_id:"WIL",year:2004,team_name:"Williams",starting_budget:180_000_000},
      {team_id:"MER",year:2025,team_name:"Mercedes",starting_budget:95_000_000},
      {team_id:"RBR",year:2025,team_name:"Red Bull",starting_budget:98_000_000},
    ],
    teamBrands:[
      // A season copy stamped with the year (what the season pack carries).
      {team_id:"WIL",year:2010,team_name:"Williams",starting_budget:180_000_000,primary_color:"#00f"},
    ],
    dbTeamLineageHistory:[
      {predecessor_team_id:"BRA",successor_team_id:"MER",effective_from_year:2010},
    ],
    dbHistoricalChampionships:{drivers:[],constructors:[
      {year:2009,constructor_id:"BRA",constructor_name:"Brawn",position:1},
      {year:2009,constructor_id:"RBR",constructor_name:"Red Bull",position:2},
      {year:2009,constructor_id:"WIL",constructor_name:"Williams",position:7},
      {year:2009,constructor_id:"X8",position:3},{year:2009,constructor_id:"X4",position:4},
      {year:2009,constructor_id:"X5",position:5},{year:2009,constructor_id:"X6",position:6},
      {year:2009,constructor_id:"X9",position:8},{year:2009,constructor_id:"X10",position:9},
      {year:2009,constructor_id:"X11",position:10},
    ]},
    ...overrides,
  };
}

test("a renamed team is paid for its predecessor's position",()=>{
  const gs=world2010();
  assert.deepEqual(predecessorTeamIds(gs,"MER",2010),["BRA"]);
  assert.deepEqual(predecessorTeamIds(gs,"MER",2011),[]);
  const mercedes=commercialRightsForSeason(gs,"MER",2010);
  assert.equal(mercedes.basis,"previous_season");
  assert.equal(mercedes.position,1);
  assert.equal(commercialRightsLabel(mercedes),"P1 of 10 in 2009 (as Brawn)");
  const virgin=commercialRightsForSeason(gs,"VIR",2010);
  assert.equal(virgin.basis,"new_entrant");
  assert.ok(virgin.annual<commercialRightsForSeason(gs,"WIL",2010).annual);
});

test("opening budgets: no team starts with 0 or with a budget from another era",()=>{
  const gs=world2010();
  const median=Math.round(REFERENCE_BUDGET_1980*financeEraDefaults(2010).sponsor_scale);
  assert.equal(eraMedianBudget(gs,2010),median);
  // The 2004 Williams row and the 2025 rows are too far from 2010.
  const williams=resolveOpeningBudget(gs,"WIL",2010);
  assert.equal(williams.source,"estimate");
  assert.equal(williams.position,7);
  const mercedes=resolveOpeningBudget(gs,"MER",2010);
  assert.equal(mercedes.source,"estimate");
  assert.equal(mercedes.position,1,"Brawn's title counts for Mercedes");
  const virgin=resolveOpeningBudget(gs,"VIR",2010);
  assert.equal(virgin.factor,NEW_ENTRANT_FACTOR);
  assert.ok(mercedes.budget>williams.budget&&williams.budget>virgin.budget&&virgin.budget>0);
  assert.equal(standingBudgetFactor(1,10),1.6);
  assert.equal(standingBudgetFactor(10,10),0.35);
});

test("opening budgets: a real row of the season, or a season either side, is kept",()=>{
  const gs=world2010({activeYear:2005,
    teams:[{team_id:"WIL"},{team_id:"RBR"}],
    dbTeamBrands:[
      {team_id:"WIL",year:2004,starting_budget:180_000_000},
      {team_id:"JAG",year:2004,starting_budget:25_000_000},
    ],
    dbTeamLineageHistory:[{predecessor_team_id:"JAG",successor_team_id:"RBR",effective_from_year:2005}],
  });
  assert.equal(resolveOpeningBudget(gs,"WIL",2005).budget,180_000_000);
  const redBull=resolveOpeningBudget(gs,"RBR",2005);
  assert.equal(redBull.source,"lineage");
  assert.equal(redBull.budget,25_000_000);
});

test("the season's team_brands get every team, and the player and the AI read the same budget",()=>{
  const gs=withOpeningTeamBudgets(world2010(),2010);
  for(const team of gs.teams){
    const row=gs.teamBrands.find((r)=>r.team_id===team.team_id&&r.year===2010);
    assert.ok(row,`${team.team_id} has a row`);
    assert.ok(row.starting_budget>0);
    assert.ok(row.maintenance_cost>0,"maintenance from the budget when the row has none");
    assert.equal(teamStartingBudget(gs,team.team_id,2010),row.starting_budget);
  }
  const williams=gs.teamBrands.find((r)=>r.team_id==="WIL");
  assert.equal(williams.primary_color,"#00f","the season row keeps its colours");
  assert.equal(williams.budget_source,"estimate");
});

test("driver contracts without a salary get the market salary; real salaries stay",()=>{
  const gs={
    activeYear:2010,
    teams:[{team_id:"WIL"}],
    drivers:[{driver_id:"d1"},{driver_id:"d2"}],
    driverRatings:[{driver_id:"d1",overall:80},{driver_id:"d2",overall:60}],
    contracts:[
      {year:2010,team_id:"WIL",driver_id:"d1",role:"Main Driver",contract_start_year:2010,contract_until_year:2010},
      {year:2010,team_id:"WIL",driver_id:"d2",role:"Second Driver",salary:900_000,contract_start_year:2010,contract_until_year:2010},
    ],
  };
  const next=withEstimatedDriverSalaries(gs,2010);
  const d1=next.contracts.find((c)=>c.driver_id==="d1");
  assert.ok(d1.salary>0);
  assert.equal(d1.salary_source,"estimate");
  assert.equal(next.contracts.find((c)=>c.driver_id==="d2").salary,900_000);
  assert.equal(teamDriverPayroll(next,"WIL",2010).length,2);
  // Nothing to fill: the same object.
  assert.equal(withEstimatedDriverSalaries(next,2010),next);
  assert.ok(withOpeningEconomy(gs,2010).contracts.every((c)=>c.salary>0));
});

test("a team with no engine row pays the era's customer lease",()=>{
  const gs={teamEngines:[{team_id:"FER",year:2010,supply_cost:0}]};
  assert.equal(teamEngineSupplyCost(gs,"FER",2010),0,"a works team with a row keeps it");
  assert.equal(teamEngineSupplyCost(gs,"FIN",2010),estimatedEngineSupplyCost(2010));
  assert.equal(estimatedEngineSupplyCost(1980),1_800_000);
  assert.equal(teamEngineSupplyCost({teamEngines:[]},"FIN",2010),0,"no engine data at all: no cost");
});
