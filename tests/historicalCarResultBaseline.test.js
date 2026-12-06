import test from "node:test";
import assert from "node:assert/strict";
import { materializeHistoricalCarBaselines } from "../src/domain/historicalCarResultBaseline.js";

const rows=[];
for(let round=1;round<=12;round++){
  for(const [team_id,driver_id,position,grid,status] of [
    ["ferrari","schumacher",1,1,"Finished"],
    ["ferrari","barrichello",3,3,"Finished"],
    ["minardi","gene",18,21,"Finished"],
    ["minardi","mazzacane",19,22,"Engine"],
  ]){
    rows.push({year:2000,round,team_id,driver_id,position,positionOrder:position,grid,status,points:position===1?10:position===3?4:0});
  }
}
test("2000 baseline aggregates both drivers and ranks consistent front runner above backmarker",()=>{
  const out=materializeHistoricalCarBaselines(rows,2000);
  assert.equal(out.length,2);
  assert.equal(out[0].team_id,"ferrari");
  assert.ok(out[0].race>out[1].race);
  assert.ok(out[0].qualifying>out[1].qualifying);
  assert.ok(out[0].reliability>out[1].reliability);
  assert.equal(out[0].evidence_driver_count,2);
  assert.equal(out[0].evidence_result_count,24);
});
test("result estimator does not use another season or unresolved entrant",()=>{
  const out=materializeHistoricalCarBaselines([...rows,{year:2001,round:1,team_id:"ferrari",driver_id:"other",position:1}],2000);
  assert.equal(out[0].evidence_result_count,24);
  assert.equal(materializeHistoricalCarBaselines([{year:2000,round:1,constructorId:6,driver_id:"a"}],2000).length,0);
});
test("accident is not counted as mechanical failure",()=>{
  const a=materializeHistoricalCarBaselines([{year:2000,round:1,team_id:"t",driver_id:"a",position:20,status:"Collision"}],2000)[0];
  const b=materializeHistoricalCarBaselines([{year:2000,round:1,team_id:"t",driver_id:"a",position:20,status:"Engine"}],2000)[0];
  assert.ok(a.reliability>b.reliability);
});

test("canonical archive F/DNF status codes are interpreted for qualifying and finishing",()=>{
  const normal=materializeHistoricalCarBaselines([{year:2000,round:1,team_id:"t",driver_id:"a",grid:1,positionOrder:1,positionText:"1",status:"Finished"}],2000)[0];
  const dnq=materializeHistoricalCarBaselines([{year:2000,round:1,team_id:"t",driver_id:"a",grid:0,positionText:"F",status:"Failed to qualify"}],2000)[0];
  assert.ok(normal.race>dnq.race);
  assert.equal(dnq.historical_dnq_rate,100);
});

test("car strength follows the team's regular pair, not one-off or customer entries",()=>{
  const rows=[];
  for(let round=1;round<=12;round++){
    rows.push({year:1980,raceId:`r${round}`,team_id:"wil",driver_id:"jones",positionOrder:1,grid:1,points:9,status:"Finished"});
    rows.push({year:1980,raceId:`r${round}`,team_id:"wil",driver_id:"reutemann",positionOrder:3,grid:3,points:4,status:"Finished"});
    rows.push({year:1980,raceId:`r${round}`,team_id:"lig",driver_id:"laffite",positionOrder:2,grid:2,points:6,status:"Finished"});
    rows.push({year:1980,raceId:`r${round}`,team_id:"lig",driver_id:"pironi",positionOrder:4,grid:4,points:3,status:"Finished"});
    for(let k=0;k<20;k++)rows.push({year:1980,raceId:`r${round}`,team_id:`x${k}`,driver_id:`x${k}`,positionOrder:5+k,grid:5+k,points:0,status:"Finished"});
  }
  // Four customer drivers, a few races each, at the back.
  for(const [driver,races] of [["c1",3],["c2",3],["c3",2],["c4",1]]){
    for(let round=1;round<=races;round++)rows.push({year:1980,raceId:`r${round}`,team_id:"wil",driver_id:driver,positionOrder:24,grid:24,points:0,status:"Finished"});
  }
  const baselines=materializeHistoricalCarBaselines(rows,1980);
  const race=(team)=>baselines.find(r=>r.team_id===team).race;
  assert.ok(race("wil")>race("lig"),`Williams ${race("wil")} vs Ligier ${race("lig")}`);
});
