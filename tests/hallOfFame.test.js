// Records, Hall of Fame and the player's career over real history plus the
// played seasons of the career world.
import test from "node:test";
import assert from "node:assert/strict";
import {
  HALL_OF_FAME_THRESHOLD,
  allTimeRecords,
  careerTotals,
  championsByYear,
  hallOfFameClass,
  hallOfFameContenders,
  hallOfFameMembers,
  hallOfFameScore,
  playerCareerSummary,
} from "../src/domain/hallOfFame.js";

// History up to 1979: Legend (retired 1975, 3 titles), Ace (active, 1 title),
// Nearly (retired, few wins). The career starts in 1980.
function world(overrides={}){
  return {
    activeYear:1980,
    careerMeta:{sourceSeason:1980},
    team:{team_id:"T1",team_name:"Team One"},
    teams:[{team_id:"T1",team_name:"Team One"},{team_id:"T2",team_name:"Team Two"}],
    drivers:[{driver_id:"ace",display_name:"Ace"},{driver_id:"kid",display_name:"Kid"},{driver_id:"legend",display_name:"Legend",status:"retired"}],
    calendar:[{round:1},{round:2}],
    dbDriverHistory:[
      {year:1970,driver_id:"legend",driver_name:"Legend",team_id:"T2",team_name:"Team Two",starts:12,races:12,wins:8,podiums:10,poles:6,points:60},
      {year:1975,driver_id:"legend",driver_name:"Legend",team_id:"T2",team_name:"Team Two",starts:14,races:14,wins:4,podiums:8,poles:3,points:40},
      {year:1978,driver_id:"ace",driver_name:"Ace",team_id:"T1",team_name:"Team One",starts:16,races:16,wins:5,podiums:9,poles:4,points:50},
      {year:1979,driver_id:"ace",driver_name:"Ace",team_id:"T1",team_name:"Team One",starts:15,races:15,wins:3,podiums:6,poles:2,points:40},
      {year:1977,driver_id:"nearly",driver_name:"Nearly",team_id:"T1",team_name:"Team One",starts:15,races:15,wins:1,podiums:3,poles:0,points:12},
      {year:1979,driver_id:"f2guy",driver_name:"F2",series_division:"F2",team_id:"X",starts:9,wins:9},
      {year:1981,driver_id:"future",driver_name:"Future",team_id:"T1",starts:15,wins:9},
    ],
    dbHistoricalChampionships:{drivers:[
      {year:1970,driver_id:"legend",driver_name:"Legend",position:1},
      {year:1972,driver_id:"legend",driver_name:"Legend",position:1},
      {year:1975,driver_id:"legend",driver_name:"Legend",position:1},
      {year:1978,driver_id:"ace",driver_name:"Ace",position:1},
      {year:1981,driver_id:"future",position:1},
    ],constructors:[
      {year:1970,constructor_id:"legacy_two",constructor_name:"Team Two",position:1},
      {year:1978,constructor_id:"T1",constructor_name:"Team One",position:1},
    ]},
    results:[],
    historySeasons:[],
    standings:{drivers:[],teams:[]},
    ...overrides,
  };
}

const race=(year,round,{winner="ace",second="kid",pole="ace",retired=[]}={})=>({
  key:`${year}-${round}`,year,round,
  qualifying:[{position:1,driver_id:pole,team_id:pole==="ace"?"T1":"T2"},{position:2,driver_id:"x"}],
  classification:[
    {position:1,driver_id:winner,team_id:winner==="ace"?"T1":"T2",points:9,constructor_points:9,fastest_lap:true},
    {position:2,driver_id:second,team_id:second==="ace"?"T1":"T2",points:6,constructor_points:6},
    {position:3,driver_id:"late",team_id:"T2",points:4,retired:retired.includes("late")},
    {position:20,driver_id:"dnq",team_id:"T2",status:"DNQ"},
  ],
});

test("totals join real history before the career and played races after",()=>{
  const gs=world({results:[race(1980,1),race(1980,2,{winner:"kid",second:"ace",pole:"kid",retired:["late"]})]});
  const t=careerTotals(gs);
  const ace=t.drivers.get("ace");
  assert.equal(ace.wins,9);            // 5 + 3 historical + 1 played
  assert.equal(ace.career.wins,1);
  assert.equal(ace.starts,33);         // 31 + 2
  assert.equal(ace.poles,7);
  assert.equal(ace.fastest_laps,1);
  assert.equal(ace.titles,1);
  assert.ok(!t.drivers.has("f2guy"),"lower series rows do not count");
  assert.ok(!t.drivers.has("future"),"real seasons after the career start never count");
  assert.equal(t.drivers.get("late").podiums,1,"a retired car is not a podium");
  assert.ok(!t.drivers.has("dnq"),"a non-starter is not a start");
  // Constructors: one race per team per GP; the legacy constructor id is matched by name.
  const two=t.teams.get("T2");
  assert.equal(two.titles,1);
  assert.equal(two.career.races,2);
  assert.equal(t.teams.get("T1").career.races,2);
});

test("a title counts once its season is over",()=>{
  const live=world({results:[race(1980,1)],standings:{drivers:[{driver_id:"kid",position:1}],teams:[{team_id:"T2",position:1}]}});
  assert.ok(!championsByYear(live).some((c)=>c.year===1980));
  const done=world({results:[race(1980,1),race(1980,2)],standings:{drivers:[{driver_id:"kid",position:1}],teams:[{team_id:"T2",position:1}]}});
  const champion=championsByYear(done).find((c)=>c.year===1980);
  assert.equal(champion.driver_id,"kid");
  assert.equal(champion.source,"save_world");
  assert.equal(careerTotals(done).drivers.get("kid").career.titles,1);
});

test("records know the holder at the start of the career and mark a record broken in it",()=>{
  const before=allTimeRecords(world());
  const wins=before.drivers.find((r)=>r.key==="wins");
  assert.equal(wins.holder.name,"Legend");
  assert.equal(wins.holder.value,12);
  assert.equal(wins.broken_in_career,false);
  // Ace wins four more in the career: 12 -> 12 tie is not broken, 8+5 = 13 is.
  const results=[1,2,3,4,5].map((round)=>race(1980,round));
  const after=allTimeRecords(world({results,calendar:[1,2,3,4,5,6].map((round)=>({round}))}));
  const now=after.drivers.find((r)=>r.key==="wins");
  assert.equal(now.holder.name,"Ace");
  assert.equal(now.holder.value,13);
  assert.equal(now.holder.career_value,5);
  assert.equal(now.holder.active,true);
  assert.equal(now.holder_at_start.name,"Legend");
  assert.equal(now.broken_in_career,true);
  const season=after.seasons.find((r)=>r.key==="driver_wins");
  assert.equal(season.holder.value,8,"8 in 1970 is still the season record");
  assert.equal(season.holder.year,1970);
  assert.ok(season.top.some((row)=>row.id==="ace"&&row.year===1980&&row.value===5&&row.career));
  assert.equal(season.broken_in_career,false);
});

test("Hall of Fame: retired drivers above the threshold, with the season they enter",()=>{
  const gs=world();
  assert.equal(hallOfFameScore({titles:1,wins:2,podiums:5,poles:2}),12+3+2+1);
  const members=hallOfFameMembers(gs);
  assert.deepEqual(members.map((m)=>m.id),["legend"]);
  assert.equal(members[0].inducted,1976,"retired: the season after the last");
  assert.equal(members[0].inducted_in_career,false);
  assert.deepEqual(members[0].title_years,[1970,1972,1975]);
  // Ace is above the threshold but still racing: a contender.
  const contenders=hallOfFameContenders(gs);
  assert.equal(contenders[0].id,"ace");
  assert.ok(contenders[0].eligible);
  assert.ok(contenders[0].score>=HALL_OF_FAME_THRESHOLD);
  assert.ok(!contenders.some((c)=>c.id==="nearly"),"long retired, not a contender");
});

test("a driver who stops racing in the career is inducted two seasons later and announced",()=>{
  // Ace races in 1980, not in 1981: inducted in 1982.
  const gs=world({activeYear:1982,historySeasons:[{year:1980,team_id:"T1",standings:{drivers:[],teams:[]}},{year:1981,team_id:"T1",standings:{drivers:[],teams:[]}}],
    results:[race(1980,1)]});
  const ace=hallOfFameMembers(gs).find((m)=>m.id==="ace");
  assert.equal(ace.inducted,1982);
  assert.equal(ace.inducted_in_career,true);
  assert.deepEqual(hallOfFameClass(gs,1982).map((m)=>m.id),["ace"]);
  assert.deepEqual(hallOfFameClass(gs,1981),[]);
  // Retired status: the next season.
  const retired=world({activeYear:1981,drivers:[{driver_id:"ace",display_name:"Ace",status:"retired"}],
    historySeasons:[{year:1980,team_id:"T1",standings:{drivers:[],teams:[]}}],results:[race(1980,1)]});
  assert.equal(hallOfFameMembers(retired).find((m)=>m.id==="ace").inducted,1981);
  // Still under contract (a season out injured or without a car): not inducted.
  const contracted={...gs,contracts:[{driver_id:"ace",team_id:"T1",role:"Main Driver",contract_start_year:1982,contract_until_year:1983}]};
  assert.ok(!hallOfFameMembers(contracted).some((m)=>m.id==="ace"));
  assert.ok(hallOfFameContenders(contracted).some((m)=>m.id==="ace"));
});

test("the player's career: seasons, results, titles",()=>{
  const gs=world({
    activeYear:1981,
    manager:{display_name:"Boss"},
    historySeasons:[{year:1980,team_id:"T1",standings:{
      drivers:[{driver_id:"ace",team_id:"T1",position:1}],
      teams:[{team_id:"T1",position:1},{team_id:"T2",position:2}],
    }}],
    results:[race(1980,1),race(1980,2),race(1981,1,{winner:"kid",second:"late",pole:"kid"})],
  });
  const summary=playerCareerSummary(gs);
  assert.equal(summary.manager,"Boss");
  assert.equal(summary.seasons.length,2);
  const [y1980,y1981]=summary.seasons;
  assert.equal(y1980.wins,2);
  assert.equal(y1980.poles,2);
  assert.equal(y1980.position,1);
  assert.equal(y1980.constructors_title,true);
  assert.equal(y1980.drivers_title,"ace");
  assert.equal(y1981.complete,false);
  assert.equal(y1981.wins,0);
  assert.equal(summary.totals.constructors_titles,1);
  assert.equal(summary.totals.best_position,1);
});
