// src/domain/qualifyingFormats.js
// Historical qualifying formats by era, used when the season data has no
// explicit rule for the year. Approximations of the real regulations; the
// rule-change votes (when implemented) start from these.

const ERA_FORMATS=Object.freeze([
  // Before 1980: timed practice sessions, best time sets the grid. Grid
  // limits before 1970 changed from race to race; from 1970 most grids took 24
  // (some 25 or 26), so a big entry no longer starts in full.
  {from:-Infinity,to:1969,rule:{
    rule_id:"era_pre1980_best_time",strategy:"best_time_across_sessions",
    session_count:2,session_lengths_min:[60,60],
  }},
  {from:1970,to:1979,rule:{
    rule_id:"era_pre1980_best_time",strategy:"best_time_across_sessions",
    session_count:2,session_lengths_min:[60,60],max_starters:24,
  }},
  // 1980-1992: two one-hour sessions (Friday/Saturday), unlimited laps.
  // 24 starters until 1981, 26 from 1982 (the grid limit stays 26 after).
  {from:1980,to:1981,rule:{
    rule_id:"era_1980_1992_two_sessions",strategy:"best_time_across_sessions",
    session_count:2,session_lengths_min:[60,60],max_starters:24,
  }},
  {from:1982,to:1992,rule:{
    rule_id:"era_1980_1992_two_sessions",strategy:"best_time_across_sessions",
    session_count:2,session_lengths_min:[60,60],max_starters:26,
  }},
  // 1993-1995: two one-hour sessions, 12 laps per driver per session.
  {from:1993,to:1995,rule:{
    rule_id:"era_1993_1995_twelve_laps",strategy:"best_time_across_sessions",
    max_starters:26,session_count:2,session_lengths_min:[60,60],lap_allowance:12,
  }},
  // 1996-2002: one Saturday hour, 12 laps.
  {from:1996,to:2002,rule:{
    rule_id:"era_1996_2002_one_hour",strategy:"single_session",
    max_starters:26,session_count:1,session_lengths_min:[60],lap_allowance:12,
  }},
  // 2003-2005: single-lap qualifying.
  {from:2003,to:2005,rule:{
    rule_id:"era_2003_2005_single_lap",strategy:"single_session",
    max_starters:26,session_count:1,session_lengths_min:[60],single_lap:true,
  }},
  // 2006: knockout 15/15/20.
  {from:2006,to:2006,rule:{
    rule_id:"era_2006_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[15,15,20],session_advance_counts:[16,10],
  }},
  // 2007-2009: knockout 20/15/10, 22 cars.
  {from:2007,to:2009,rule:{
    rule_id:"era_2007_2009_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[20,15,10],session_advance_counts:[16,10],
  }},
  // 2010-2012: 24 cars.
  {from:2010,to:2012,rule:{
    rule_id:"era_2010_2012_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[20,15,10],session_advance_counts:[17,10],
  }},
  {from:2013,to:2013,rule:{
    rule_id:"era_2013_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[20,15,10],session_advance_counts:[16,10],
  }},
  // 2014: 18/15/12.
  {from:2014,to:2014,rule:{
    rule_id:"era_2014_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[18,15,12],session_advance_counts:[16,10],
  }},
  // 2015 onwards: 20 cars, 18/15/12.
  {from:2015,to:2025,rule:{
    rule_id:"era_2015_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[18,15,12],session_advance_counts:[15,10],
  }},
  // 2026: 22 cars.
  {from:2026,to:Infinity,rule:{
    rule_id:"era_2026_knockout",strategy:"knockout",
    max_starters:26,session_count:3,session_lengths_min:[18,15,12],session_advance_counts:[16,10],
  }},
]);

export function historicalQualifyingFormat(year){
  const y=Number(year);
  const row=ERA_FORMATS.find((era)=>y>=era.from&&y<=era.to)??ERA_FORMATS[2];
  const rule=row.rule;
  return {
    ...rule,
    session_lengths_min:[...rule.session_lengths_min],
    session_advance_counts:rule.session_advance_counts?[...rule.session_advance_counts]:undefined,
    session_day_offsets:rule.session_count>=2&&rule.strategy!=="knockout"
      ?Array.from({length:rule.session_count},(_,index)=>index===rule.session_count-1?-1:-2)
      :Array.from({length:rule.session_count},()=>-1),
    year:Number.isFinite(y)?y:null,
    rule_source:"historical_era_format",
  };
}

/** Parse a session length ("1h", "60", "45m", 3600000) into milliseconds. */
export function sessionLengthMs(value,fallbackMin=60){
  if(value==null||value==="")return fallbackMin*60000;
  if(typeof value==="number"&&Number.isFinite(value)){
    return value>1000?value:value*60000;
  }
  const text=String(value).trim().toLowerCase();
  const hours=text.match(/^(\d+(?:\.\d+)?)\s*h/);
  if(hours)return Math.round(Number(hours[1])*3600000);
  const minutes=text.match(/^(\d+(?:\.\d+)?)\s*(m|min)?$/);
  if(minutes)return Math.round(Number(minutes[1])*60000);
  return fallbackMin*60000;
}

/** Length of one qualifying session of a rule (1-based index). */
export function qualifyingSessionLengthMs(rule,sessionIndex=1){
  const lengths=Array.isArray(rule?.session_lengths_min)?rule.session_lengths_min:null;
  const fromList=lengths?.[Math.max(0,Number(sessionIndex)-1)];
  if(fromList!=null)return sessionLengthMs(Number(fromList));
  return sessionLengthMs(rule?.session_length,60);
}
