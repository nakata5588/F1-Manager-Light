import test from "node:test";
import assert from "node:assert/strict";
import { materializeHistoricalSeasonCarStats } from "../src/domain/historicalCarSeasonMaterialization.js";
import { materializeNextSeasonCarStats } from "../src/domain/nextSeasonMaterialization.js";
import { teamCarPerformance } from "../src/domain/carPerformance.js";

const evidence=(team,race,qualifying=race)=>({
  year:2000,team_id:team,race,qualifying,reliability:85,
  confidence:"medium",evidence_driver_count:2,evidence_result_count:30,
  source:"same_season_results_baseline_v1",
});
test("selected 2000 season derives two different cars from both-driver historical evidence",()=>{
  const rows=materializeHistoricalSeasonCarStats({
    year:2000,teamIds:["ferrari","minardi"],
    resultBaselines:[evidence("ferrari",92,94),evidence("minardi",50,48)],
  });
  assert.equal(rows.length,2);
  assert.equal(rows[0].generation_source,"historical_results_inference");
  assert.ok(rows[0].chassis_spec>rows[1].chassis_spec);
  assert.equal(rows[0].historical_evidence_driver_count,2);
  const gs={activeYear:2000,team:{team_id:"ferrari"},carStats:rows,teamEngines:[]};
  assert.ok(teamCarPerformance(gs,"ferrari").race>teamCarPerformance(gs,"minardi").race);
});
test("1980 exact car specifications have priority over inferred results",()=>{
  const original={year:1980,team_id:"renault",chassis_spec:88,aero_spec:82,reliability:77};
  const rows=materializeHistoricalSeasonCarStats({
    year:1980,teamIds:["renault"],explicitRows:[original],
    resultBaselines:[{...evidence("renault",30),year:1980}],
  });
  assert.equal(rows[0].chassis_spec,88);
  assert.equal(rows[0].generation_source,undefined);
});
test("proxy is transparently used when verified entrant matches are insufficient",()=>{
  const rows=materializeHistoricalSeasonCarStats({
    year:2000,teamIds:["mclaren"],
    resultProxies:[{year:2000,team_id:"mclaren",overall_competitiveness_proxy:90,qualifying_index:95,event_records:32}],
  });
  assert.equal(rows[0].historical_baseline_source,"derived_race_results_competitiveness_proxy");
  assert.equal(rows[0].historical_baseline_confidence,"low");
  assert.ok(rows[0].aero_spec>rows[0].chassis_spec);
});
test("2001 rollover evolves from simulated 2000 car rather than reading future archive",()=>{
  const generated=materializeHistoricalSeasonCarStats({
    year:2000,teamIds:["ferrari"],resultBaselines:[evidence("ferrari",92)],
  });
  const next=materializeNextSeasonCarStats({activeYear:2000,carStats:generated,team:{team_id:"ferrari"}},2001);
  assert.equal(next[0].generation_source,"simulated_car_carryover");
  assert.equal(next[0].source_season,2000);
  assert.equal(next[0].chassis_spec,92);
});
test("year filter prevents future Results from changing the selected initial season",()=>{
  const rows=materializeHistoricalSeasonCarStats({
    year:2000,teamIds:["ferrari"],resultBaselines:[{...evidence("ferrari",99),year:2001}],
    inheritedRows:[{year:1999,team_id:"ferrari",chassis_spec:70}],
  });
  assert.equal(rows[0].chassis_spec,70);
});

test("manual car specs keep their scale but follow the season's verified results order",()=>{
  const manual=(team,level)=>({year:1980,team_id:team,chassis_spec:level+1,aero_spec:level-1,gearbox_spec:level,suspension_spec:level,brakes_spec:level,cooling_spec:level,reliability:0.8});
  const verified=(team,race)=>({year:1980,team_id:team,race,qualifying:race,reliability:80,confidence:"medium",evidence_driver_count:2,source:"same_season_results_baseline_v1"});
  const rows=materializeHistoricalSeasonCarStats({
    year:1980,teamIds:["fer","wil","lig","osl","sha"],
    explicitRows:[manual("fer",85),manual("wil",84),manual("lig",82),manual("osl",70),manual("sha",72)],
    resultBaselines:[verified("fer",66),verified("wil",84),verified("lig",77),verified("osl",53)],
  });
  const level=(team)=>{const r=rows.find(x=>x.team_id===team);return (r.chassis_spec+r.aero_spec+r.gearbox_spec+r.suspension_spec+r.brakes_spec+r.cooling_spec)/6;};
  assert.ok(level("wil")>level("lig")&&level("lig")>level("fer")&&level("fer")>level("osl"),"results order");
  const r=rows.find(x=>x.team_id==="wil");
  assert.equal(r.generation_source,"manual_specs_results_calibrated");
  assert.equal(r.chassis_spec-r.aero_spec,2,"per-team spec shape is preserved");
  assert.equal(rows.find(x=>x.team_id==="sha").generation_source,undefined,"teams without verified results keep manual specs");
  const levels=["fer","wil","lig","osl"].map(level);
  assert.ok(Math.max(...levels)-Math.min(...levels)<20,"keeps the manual era spread");
});

test("with engine power, the whole car is levelled to results and the engine keeps its power",()=>{
  const manual=(team,level)=>({year:1980,team_id:team,chassis_spec:level,aero_spec:level,gearbox_spec:level,suspension_spec:level,brakes_spec:level,cooling_spec:level,reliability:0.8});
  const verified=(team,race)=>({year:1980,team_id:team,race,qualifying:race,reliability:80,confidence:"medium",evidence_driver_count:2,source:"same_season_results_baseline_v1"});
  const teams=["fer","wil","lig","bra"];
  const rows=materializeHistoricalSeasonCarStats({
    year:1980,teamIds:teams,
    explicitRows:[manual("fer",80),manual("wil",80),manual("lig",78),manual("bra",77)],
    resultBaselines:[verified("fer",70),verified("wil",84),verified("lig",80),verified("bra",78)],
    teamEngines:[{team_id:"fer",power:91},{team_id:"wil",power:80},{team_id:"lig",power:81},{team_id:"bra",power:80}],
  });
  const spec=(team)=>rows.find((row)=>row.team_id===team).chassis_spec;
  const total=(team,power)=>spec(team)*0.64+power*0.28;
  assert.ok(total("wil",80)>total("lig",81)&&total("lig",81)>total("bra",80)&&total("bra",80)>total("fer",91),
    "whole-car level (specs + engine) follows the results order");
  assert.ok(spec("wil")-spec("fer")>6,"the strong-engine car pays for it in the chassis");
  assert.equal(rows.find((row)=>row.team_id==="fer").generation_source,"manual_specs_engine_results_calibrated");
});
