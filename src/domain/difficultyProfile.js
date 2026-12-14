// src/domain/difficultyProfile.js
// Career difficulty. Chosen once at New Game and stored in careerMeta, so it
// survives season rollovers and save/load. The numbers come from
// public/data/ai_difficulty.json (dbAIDifficulty); the built-in table below
// mirrors it and is only used when that file is missing.
//
// What each value changes:
// - aiDriverMultiplier: AI drivers' race and qualifying scores (RW2).
// - aiOvertakeBias / aiDefenceBias: AI drivers' overtaking and defending.
// - aiStrategyErrorProb: chance per lap that an AI pit wall hesitates and
//   keeps its previous pace/engine/battle orders (RaceAIManager).
// - aiPitErrorMultiplier: AI pit crews' error chance.
// - playerBudgetMultiplier: the player's starting budget.

const finite=(value,fallback)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

export const DIFFICULTY_LEVELS=Object.freeze([
  Object.freeze({id:"easy",label:"Easy",description:"Slower, less sharp AI and a bigger starting budget."}),
  Object.freeze({id:"normal",label:"Normal",description:"The historical balance."}),
  Object.freeze({id:"hard",label:"Hard",description:"Quicker AI drivers, fewer AI mistakes and a tighter budget."}),
  Object.freeze({id:"legend",label:"Legend",description:"The strongest AI and the tightest budget."}),
]);

const BUILT_IN=Object.freeze({
  easy:{driver_attr_multiplier:0.95,team_budget_multiplier:1.1,strategy_error_prob:0.12,ai_overtake_bias:0.9,ai_defense_bias:0.9,pit_error_mult:1.1},
  normal:{driver_attr_multiplier:1,team_budget_multiplier:1,strategy_error_prob:0.08,ai_overtake_bias:1,ai_defense_bias:1,pit_error_mult:1},
  hard:{driver_attr_multiplier:1.03,team_budget_multiplier:0.95,strategy_error_prob:0.06,ai_overtake_bias:1.05,ai_defense_bias:1.05,pit_error_mult:0.95},
  legend:{driver_attr_multiplier:1.06,team_budget_multiplier:0.9,strategy_error_prob:0.04,ai_overtake_bias:1.1,ai_defense_bias:1.1,pit_error_mult:0.9},
});

const ALIASES=Object.freeze({casual:"easy",standard:"normal",pro:"hard"});

export function normalizeDifficultyId(value){
  const id=String(value??"").trim().toLowerCase();
  const resolved=ALIASES[id]||id;
  return Object.hasOwn(BUILT_IN,resolved)?resolved:"normal";
}

export function difficultyProfile(gs){
  const id=normalizeDifficultyId(gs?.careerMeta?.difficulty);
  const rows=Array.isArray(gs?.dbAIDifficulty)?gs.dbAIDifficulty:[];
  const row=rows.find((entry)=>String(entry?.level_id??"").trim().toLowerCase()===id)||{};
  const base=BUILT_IN[id];
  const value=(key,min,max)=>Math.max(min,Math.min(max,finite(row[key],base[key])));
  return {
    id,
    label:DIFFICULTY_LEVELS.find((level)=>level.id===id)?.label??id,
    aiDriverMultiplier:value("driver_attr_multiplier",0.8,1.2),
    playerBudgetMultiplier:value("team_budget_multiplier",0.5,2),
    aiStrategyErrorProb:value("strategy_error_prob",0,0.5),
    aiOvertakeBias:value("ai_overtake_bias",0.7,1.3),
    aiDefenceBias:value("ai_defense_bias",0.7,1.3),
    aiPitErrorMultiplier:value("pit_error_mult",0.5,2),
  };
}

/**
 * Store the chosen difficulty on a new career and apply its starting budget.
 * `startingBudget` (Create Team) is used as given; otherwise the opening
 * budget is scaled by the level's budget multiplier.
 */
export function applyCareerDifficulty(gs,difficulty,{startingBudget=null}={}){
  if(!gs)return gs;
  const id=normalizeDifficultyId(difficulty);
  const withMeta={...gs,careerMeta:{...(gs.careerMeta||{}),difficulty:id}};
  const profile=difficultyProfile(withMeta);
  const current=finite(gs?.finances?.balance,finite(gs?.team?.budget,0));
  const budget=Math.max(0,Math.round(startingBudget==null
    ?current*profile.playerBudgetMultiplier
    :finite(startingBudget,current)));
  return {
    ...withMeta,
    team:gs.team?{...gs.team,budget}:gs.team,
    finances:{...(gs.finances||{}),budget,balance:budget},
  };
}
