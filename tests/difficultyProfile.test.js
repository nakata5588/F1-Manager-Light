import test from "node:test";
import assert from "node:assert/strict";
import { applyCareerDifficulty, difficultyProfile, normalizeDifficultyId } from "../src/domain/difficultyProfile.js";
import { applyRaceAIManagement } from "../src/race2/core/RaceAIManager.js";

test("difficulty ids are normalised and default to normal",()=>{
  assert.equal(normalizeDifficultyId("Hard"),"hard");
  assert.equal(normalizeDifficultyId("Casual"),"easy");
  assert.equal(normalizeDifficultyId(""),"normal");
  assert.equal(difficultyProfile({}).id,"normal");
});

test("the profile reads ai_difficulty rows and orders the levels",()=>{
  const rows=[{level_id:"hard",driver_attr_multiplier:"1.04",team_budget_multiplier:"0.9",strategy_error_prob:"0.05",ai_overtake_bias:"1.05",ai_defense_bias:"1.05",pit_error_mult:"0.95"}];
  const hard=difficultyProfile({careerMeta:{difficulty:"hard"},dbAIDifficulty:rows});
  assert.equal(hard.aiDriverMultiplier,1.04,"data file wins over the built-in table");
  const easy=difficultyProfile({careerMeta:{difficulty:"easy"}});
  const legend=difficultyProfile({careerMeta:{difficulty:"legend"}});
  assert.ok(easy.aiDriverMultiplier<1&&legend.aiDriverMultiplier>hard.aiDriverMultiplier);
  assert.ok(easy.playerBudgetMultiplier>1&&legend.playerBudgetMultiplier<1);
  assert.ok(easy.aiStrategyErrorProb>legend.aiStrategyErrorProb);
});

test("a new career stores the difficulty and scales the starting budget",()=>{
  const gs={team:{team_id:"t",budget:1000000},finances:{budget:1000000,balance:1000000},careerMeta:{started:true}};
  const easy=applyCareerDifficulty(gs,"easy");
  assert.equal(easy.careerMeta.difficulty,"easy");
  assert.equal(easy.careerMeta.started,true);
  assert.equal(easy.finances.balance,1100000);
  assert.equal(easy.team.budget,1100000);
  const custom=applyCareerDifficulty(gs,"hard",{startingBudget:750000});
  assert.equal(custom.finances.balance,750000,"Create Team budget is used as chosen");
});

test("an AI pit wall sometimes keeps its previous orders",()=>{
  const car=(id,prob)=>({carId:id,completedLaps:10,fuelKg:100,tyre:{condition:80},
    performance:{driver:{aggression:60,raceIntelligence:60,strategyErrorProb:prob}},
    resources:{paceMode:"conserve",engineMode:"normal",fuelBurnKgPerKm:0.5,strategy:{aiControlled:true}},commands:{}});
  const ids=Array.from({length:40},(_,i)=>`c${i}`);
  const state={seed:"d",track:{lengthM:5000,laps:50},session:{lapLimit:50},
    classification:ids.map((carId,i)=>({carId,intervalMs:i?400:0,lapsBehind:0}))};
  const never=applyRaceAIManagement(state,ids.map((id)=>car(id,0)));
  assert.ok(never.every((c)=>c.aiManager.reason!=="hesitated"));
  const often=applyRaceAIManagement(state,ids.map((id)=>car(id,0.5)));
  const hesitated=often.filter((c)=>c.aiManager.reason==="hesitated");
  assert.ok(hesitated.length>5&&hesitated.length<35);
  assert.ok(hesitated.every((c)=>c.resources.paceMode==="conserve"),"previous orders kept");
});
