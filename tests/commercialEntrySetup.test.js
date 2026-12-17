// Commercial Score from history, the player's second car at a one-car
// historical entry, and the engineer's setup from driver feedback.
import test from "node:test";
import assert from "node:assert/strict";
// TV and commercial rights run with the commercial tests.
import "./commercialRights.test.js";
import "./openingBudgets.test.js";

import {
  COMMERCIAL_SCORE_FLOOR,
  currentCommercialScore,
  generatedSponsorOffers,
  sponsorEligibility,
} from "../src/domain/sponsorMarket.js";
import { buildRaceEntryState } from "../src/domain/raceEntry.js";
import {
  feedbackSetupProposal,
  setupControlsForYear,
  setupQuality,
  trackSetupOptimum,
} from "../src/domain/carSetup.js";

function world(overrides={}){
  return {
    activeYear:1980,
    currentDateISO:"1980-01-01",
    team:{team_id:"P",team_name:"Player"},
    teams:[{team_id:"P",team_name:"Player"},{team_id:"A",team_name:"AI One"}],
    results:[],
    standings:{drivers:[],teams:[]},
    teamBrands:[
      {team_id:"P",year:1980,starting_budget:5_000_000},
      {team_id:"A",year:1980,starting_budget:8_000_000},
    ],
    ...overrides,
  };
}

test("the Commercial Score comes from the team's history and never starts at zero",()=>{
  const gs=world({commercialScore:null,teamReputationState:{P:{reputation:35},A:{reputation:80}}});
  const player=currentCommercialScore(gs,"P");
  const big=currentCommercialScore(gs,"A");
  assert.ok(player>=COMMERCIAL_SCORE_FLOOR,"a new career starts above the floor, not at 0");
  assert.ok(big>player,"a team with a bigger history is worth more to sponsors");
  // The entry tier of the market is always within reach.
  const entry=generatedSponsorOffers(gs,1980).filter((sp)=>sp.market_tier==="entry");
  assert.ok(entry.length>0);
  assert.ok(entry.every((sp)=>sponsorEligibility(sp,player).eligible));
  // Once the season is running the stored score is used, with the floor.
  assert.equal(currentCommercialScore({...gs,commercialScore:57},"P"),57);
  assert.equal(currentCommercialScore({...gs,commercialScore:0},"P"),COMMERCIAL_SCORE_FLOOR);
});

function entryWorld(){
  const contract=(team,driver,role)=>({year:1980,team_id:team,driver_id:driver,role,contract_start_year:1980,contract_until_year:1980});
  return {
    activeYear:1980,
    currentDateISO:"1980-01-10",
    team:{team_id:"P",team_name:"Player"},
    teams:[{team_id:"P"},{team_id:"A"}],
    drivers:["D1","D2","D3","D4","D5"].map((driver_id)=>({driver_id})),
    contracts:[
      contract("P","D1","main_driver"),
      contract("P","D2","second_driver"),
      contract("P","D5","reserve_driver"),
      contract("A","D3","main_driver"),
      contract("A","D4","second_driver"),
    ],
  };
}

test("a historical one-car entry does not stop the player's second race driver",()=>{
  const gs=entryWorld();
  const gp={gp_id:"arg",race_date:"1980-01-13"};
  const state=buildRaceEntryState(gs,{gp,roundIndex:0,teamEntryLimits:{P:1,A:1}});
  const player=state.entries.filter((entry)=>entry.team_id==="P");
  const ai=state.entries.filter((entry)=>entry.team_id==="A");
  assert.deepEqual(player.map((entry)=>entry.driver_id),["D1","D2"]);
  assert.ok(player.every((entry)=>entry.status==="confirmed"));
  assert.equal(ai.length,1,"AI teams keep the historical entry");
  // A team absent from the event (limit 0) stays out, player or not.
  const out=buildRaceEntryState(gs,{gp,roundIndex:0,teamEntryLimits:{P:0}});
  assert.equal(out.entries.filter((entry)=>entry.team_id==="P").length,0);
  // With one race driver the player still runs one car.
  const single={...gs,contracts:gs.contracts.filter((row)=>row.driver_id!=="D2")};
  const one=buildRaceEntryState(single,{gp,roundIndex:0,teamEntryLimits:{P:1}});
  assert.equal(one.entries.filter((entry)=>entry.team_id==="P").length,1);
});

const track=(severities,id="t1")=>({trackId:id,year:1980,speedProfile:{samples:severities.map((severity)=>({severity}))}});

test("the engineer's next setup follows the driver's feedback; better feedback gets closer",()=>{
  const optimum=trackSetupOptimum(track([0.1,0.5,0.8,0.2,0.6]));
  const year=1980;
  const controls=setupControlsForYear(year);
  const start=Object.fromEntries(controls.map((id)=>[id,Math.max(0,Math.min(100,optimum[id]+30))]));
  const runs=(feedback,count)=>{
    let values=start;
    for(let run=0;run<count;run++){
      values=feedbackSetupProposal(values,optimum,year,{technicalFeedback:feedback,engineerSkill:60,knowledge:40,seed:`run${run}`});
    }
    return setupQuality(values,optimum,year);
  };
  const before=setupQuality(start,optimum,year);
  assert.ok(runs(60,1)>before,"one run of feedback improves the setup");
  assert.ok(runs(90,3)>runs(30,3),"a driver with better technical feedback ends closer");
  assert.ok(runs(60,3)>runs(60,1),"more runs get closer");
  // Controls already within what the driver can feel are left alone.
  const near=Object.fromEntries(controls.map((id)=>[id,optimum[id]+1]));
  const kept=feedbackSetupProposal(near,optimum,year,{technicalFeedback:60});
  for(const id of controls)assert.equal(kept[id],Math.round(near[id]));
});
