import test from "node:test";
import assert from "node:assert/strict";
import {
  commercialRightsApply,
  commercialRightsForSeason,
  constructorsFundShare,
  constructorsStandingsForSeason,
} from "../src/domain/commercialRights.js";
import { constructorsPrizeMoney, teamAnnualBudgetLines } from "../src/domain/teamEconomy.js";
import { applyEconomyTick } from "../src/engine/EconomyEngine.js";
import { applyAIEconomy } from "../src/engine/AIEconomyEngine.js";

// A 1985 world: real 1984 championship for the first season of the career.
function world(overrides={}){
  return {
    activeYear:1985,
    currentDateISO:"1985-02-01",
    team:{team_id:"P",team_name:"Player",budget:5_000_000},
    finances:{balance:5_000_000,budget:5_000_000},
    financeLog:[],
    inbox:[],
    teams:[{team_id:"P"},{team_id:"A"},{team_id:"B"},{team_id:"N"}],
    calendar:[{round:1,race_date:"1985-04-07"},{round:2,race_date:"1985-05-05"}],
    results:[],
    standings:{drivers:[],teams:[]},
    dbHistoricalChampionships:{drivers:[],constructors:[
      {year:1984,constructor_id:"A",points:140,position:1},
      {year:1984,constructor_id:"P",points:60,position:2},
      {year:1984,constructor_id:"B",points:5,position:3},
    ]},
    aiTechnicalWorld:{version:1,teams:{
      A:{team_id:"A",budget:3_000_000,initial_budget:3_000_000,economy:{season_year:1985,opening_budget:3_000_000},finance_log:[]},
      N:{team_id:"N",budget:1_000_000,initial_budget:1_000_000,economy:{season_year:1985,opening_budget:1_000_000},finance_log:[]},
    }},
    ...overrides,
  };
}

test("shared commercial rights start in 1981; before, the season-end fund",()=>{
  assert.equal(commercialRightsApply(1980),false);
  assert.equal(commercialRightsApply(1981),true);
  assert.equal(commercialRightsForSeason(world({activeYear:1980}),"P",1980).applies,false);
});

test("the season is paid for last season's position, the new entrant half of the last share",()=>{
  const gs=world();
  const p=commercialRightsForSeason(gs,"P",1985);
  assert.equal(p.position,2);
  assert.equal(p.field_size,3);
  assert.equal(p.source,"historical");
  assert.equal(p.annual,constructorsFundShare(gs,1985,2,3));
  assert.equal(p.monthly,Math.round(p.annual/12));
  const a=commercialRightsForSeason(gs,"A",1985);
  assert.ok(a.annual>p.annual);
  const n=commercialRightsForSeason(gs,"N",1985);
  assert.equal(n.basis,"new_entrant");
  assert.equal(n.annual,Math.round(constructorsFundShare(gs,1985,3,3)*0.5/1000)*1000);
  // The prize fund and the commercial rights are the same money.
  assert.equal(constructorsPrizeMoney(gs,1985,2,3),p.annual);
});

test("a played season overrides the real championship",()=>{
  const gs=world({historySeasons:[{year:1984,standings:{teams:[
    {team_id:"P",points:90,position:1},{team_id:"A",points:80,position:2},{team_id:"B",points:0,position:3},
  ]}}]});
  assert.equal(constructorsStandingsForSeason(gs,1984).source,"save_world");
  assert.equal(commercialRightsForSeason(gs,"P",1985).position,1);
});

test("the player is paid monthly, once a month, and the fund is not paid again at season end",()=>{
  let gs=applyEconomyTick(world());
  const rights=commercialRightsForSeason(world(),"P",1985);
  const rows=gs.financeLog.filter((row)=>row.category==="Commercial Rights");
  assert.equal(rows.length,1);
  assert.equal(rows[0].amount,rights.monthly);
  assert.equal(rows[0].dateISO,"1985-01-31");
  assert.equal(applyEconomyTick(gs).financeLog.filter((row)=>row.category==="Commercial Rights").length,1);

  // Season end (1985): no season-end fund, the mail says what 1986 pays.
  const end=applyEconomyTick(world({
    currentDateISO:"1985-05-06",
    currentRound:1,
    results:[{key:"r1",year:1985,classification:[{position:1,driver_id:"p1",team_id:"P",constructor_points:9}]},{key:"r2",year:1985,classification:[{position:1,driver_id:"p1",team_id:"P",constructor_points:9}]}],
    standings:{drivers:[{driver_id:"p1"}],teams:[{team_id:"P",points:18,position:1},{team_id:"A",points:0,position:2}]},
  }));
  assert.ok(!end.financeLog.some((row)=>row.category==="Prize Money - Constructors"));
  const mail=end.inbox.find((row)=>/commercial review/.test(row.subject));
  assert.match(mail.body,/Commercial rights for 1986 \(P1\)/);
});

test("AI teams are paid the same way, and plan with it",()=>{
  let gs=applyAIEconomy({...world(),currentDateISO:"1985-01-31"});
  const a=gs.aiTechnicalWorld.teams.A.finance_log.find((row)=>row.category==="Commercial Rights");
  assert.equal(a.amount,commercialRightsForSeason(world(),"A",1985).monthly);
  const n=gs.aiTechnicalWorld.teams.N.finance_log.find((row)=>row.category==="Commercial Rights");
  assert.equal(n.amount,commercialRightsForSeason(world(),"N",1985).monthly);
  const lines=teamAnnualBudgetLines(world(),"A",1985);
  assert.equal(lines.commercialRightsAnnual,commercialRightsForSeason(world(),"A",1985).annual);
  // 1980: nothing monthly.
  assert.equal(teamAnnualBudgetLines(world({activeYear:1980}),"A",1980).commercialRightsMonthly,0);
});

test("a historical constructor with another id is found by its name",()=>{
  const gs=world({teams:[{team_id:"P",team_name:"Player"},{team_id:"L",team_name:"Lotus"}],
    dbHistoricalChampionships:{constructors:[
      {year:1984,constructor_id:"P",position:1},
      {year:1984,constructor_id:"legacy_constructor_lotus",constructor_name:"Lotus",position:2},
    ]}});
  const lotus=commercialRightsForSeason(gs,"L",1985);
  assert.equal(lotus.basis,"previous_season");
  assert.equal(lotus.position,2);
});

test("1979 still ends with the season-end prize fund",()=>{
  const end=applyEconomyTick(world({
    activeYear:1979,
    currentDateISO:"1979-05-06",
    currentRound:1,
    calendar:[{round:1,race_date:"1979-04-07"},{round:2,race_date:"1979-05-05"}],
    results:[{key:"r1",year:1979,classification:[]},{key:"r2",year:1979,classification:[]}],
    standings:{drivers:[{driver_id:"x"}],teams:[{team_id:"A",points:9,position:1},{team_id:"P",points:3,position:2}]},
  }));
  const fund=end.financeLog.find((row)=>row.category==="Prize Money - Constructors");
  assert.equal(fund.amount,constructorsPrizeMoney(end,1979,2,2));
  assert.ok(!end.financeLog.some((row)=>row.category==="Commercial Rights"));
});
