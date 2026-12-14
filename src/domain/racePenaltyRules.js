// src/domain/racePenaltyRules.js
// In-race penalty rules by season, read from penalties_rules.json.
//
// Each rule row names an offence (jump_start, pit_speeding, unsafe_release,
// causing_collision) and the sanction for the given year: a time penalty in
// seconds added to the race time, or a drive-through. Rows without an explicit
// offence are matched by their rule_id prefix, so older data keeps working.

export const RACE_PENALTY_OFFENCES=Object.freeze([
  "jump_start",
  "pit_speeding",
  "unsafe_release",
  "causing_collision",
]);

// Mirrors public/data/penalties_rules.json for the race offences. Used when the
// game data has not been loaded (tests, old saved races).
export const RACE_PENALTY_RULES_FALLBACK=Object.freeze([
  {rule_id:"pen_jump_start_1min",offence:"jump_start",year_from:1950,year_to:1990,type:"time",value:60,units:"seconds",during:"race"},
  {rule_id:"pen_jump_start",offence:"jump_start",year_from:1991,year_to:2024,type:"drive_through",value:1,units:"event",during:"race"},
  {rule_id:"pen_speeding_pit",offence:"pit_speeding",year_from:1994,year_to:2024,type:"drive_through",value:1,units:"event",during:"race"},
  {rule_id:"pen_unsafe_release_dt",offence:"unsafe_release",year_from:2005,year_to:2013,type:"drive_through",value:1,units:"event",during:"race"},
  {rule_id:"pen_unsafe_release",offence:"unsafe_release",year_from:2014,year_to:2024,type:"time",value:10,units:"seconds",during:"race"},
  {rule_id:"pen_causing_collision_dt",offence:"causing_collision",year_from:2003,year_to:2013,type:"drive_through",value:1,units:"event",during:"race"},
  {rule_id:"pen_causing_collision",offence:"causing_collision",year_from:2014,year_to:2024,type:"time",value:10,units:"seconds",during:"race"},
]);

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

const PREFIX_OFFENCE=[
  ["pen_jump_start","jump_start"],
  ["pen_speeding_pit","pit_speeding"],
  ["pen_unsafe_release","unsafe_release"],
  ["pen_causing_collision","causing_collision"],
];

export function racePenaltyOffenceOf(rule){
  const explicit=String(rule?.offence??"").trim();
  if(RACE_PENALTY_OFFENCES.includes(explicit))return explicit;
  const id=String(rule?.rule_id??"");
  return PREFIX_OFFENCE.find(([prefix])=>id.startsWith(prefix))?.[1]??null;
}

function normalizedRule(rule){
  const offence=racePenaltyOffenceOf(rule);
  const type=String(rule?.type??"").toLowerCase();
  if(!offence||!["time","drive_through"].includes(type))return null;
  return {
    ruleId:String(rule?.rule_id??offence),
    offence,
    type,
    valueS:type==="time"?Math.max(0,finite(rule?.value,0)):null,
  };
}

/**
 * Race penalty rules for one season: {jump_start:{ruleId,offence,type,valueS}, …}.
 * Offences without a rule that season are absent (no penalty).
 */
export function racePenaltyRulesForYear(yearInput,rows=null){
  const year=finite(yearInput,null);
  const source=Array.isArray(rows)&&rows.some((row)=>racePenaltyOffenceOf(row))
    ?rows
    :RACE_PENALTY_RULES_FALLBACK;
  const out={};
  for(const row of source){
    if(String(row?.during??"race").toLowerCase()!=="race")continue;
    const from=finite(row?.year_from,-Infinity);
    const to=finite(row?.year_to,Infinity);
    if(year!=null&&(year<from||year>to))continue;
    const rule=normalizedRule(row);
    if(rule&&!out[rule.offence])out[rule.offence]=rule;
  }
  return out;
}
