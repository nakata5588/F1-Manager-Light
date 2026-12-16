import test from "node:test";
import assert from "node:assert/strict";

import {
  constructorsPrizeMoney,
  sponsorContractsForNewSeason,
  sponsorIsActiveInYear,
  sponsorMonthlyFee,
  sponsorObjectiveMet,
  sponsorPenaltyShare,
  projectedOperatingShortfall,
  teamAnnualBudgetLines,
} from "../src/domain/teamEconomy.js";
import { aiDevelopmentAllowance, aiEconomyDue, applyAIEconomy } from "../src/engine/AIEconomyEngine.js";
import { applyEconomyTick } from "../src/engine/EconomyEngine.js";
import {
  aiSponsorSignings,
  generatedSponsorOffers,
  sponsorEligibility,
  sponsorEraScale,
  sponsorMarketOffers,
} from "../src/domain/sponsorMarket.js";

const CALENDAR=[
  {round:1,race_date:"1980-03-02"},
  {round:2,race_date:"1980-05-04"},
];

function world(overrides={}){
  return {
    activeYear:1980,
    currentDateISO:"1980-01-01",
    team:{team_id:"P",team_name:"Player",budget:5_000_000},
    finances:{balance:5_000_000,budget:5_000_000},
    financeLog:[],
    inbox:[],
    teams:[{team_id:"P",team_name:"Player"},{team_id:"A",team_name:"AI One"},{team_id:"B",team_name:"AI Two"}],
    calendar:CALENDAR,
    results:[],
    standings:{drivers:[],teams:[]},
    financialRules:[{year_from:1979,year_to:1985,prize_money_per_point:12000,win_bonus:50000}],
    teamBrands:[
      {team_id:"P",year:1980,starting_budget:5_000_000,maintenance_cost:120_000},
      {team_id:"A",year:1980,starting_budget:8_000_000,maintenance_cost:120_000},
      {team_id:"B",year:1980,starting_budget:2_000_000,maintenance_cost:120_000},
    ],
    teamEngines:[
      {team_id:"P",year:1980,supply_cost:1_200_000},
      {team_id:"A",year:1980,supply_cost:2_400_000},
      {team_id:"B",year:1980,supply_cost:2_400_000},
    ],
    contracts:[
      {team_id:"P",driver_id:"p1",driver_name:"Player One",role:"Main Driver",salary:240_000,bonus_championship:100_000,contract_start_year:1980,contract_until_year:1981},
      {team_id:"A",driver_id:"a1",driver_name:"AI One",role:"Main Driver",salary:600_000,bonus_win:20_000,bonus_podium:5_000,bonus_championship:200_000,contract_start_year:1980,contract_until_year:1981},
      {team_id:"B",driver_id:"b1",driver_name:"AI Two",role:"Main Driver",salary:120_000,contract_start_year:1980,contract_until_year:1980},
    ],
    staffContracts:[
      {team_id:"A",staff_id:"s1",staff_name:"Designer",role:"chief_designer",salary:240_000,contract_start_year:1980,contract_until_year:1982},
    ],
    sponsorsContracts:[
      {year:1980,team_id:"P",sponsor_id:"sp_p",sponsor_name:"Player Oil",start_year:1980,end_year:1981,anual_income:1_440_000,cash_upfront:240_000,monthly_fee:100_000,penalties:"-10% if no points"},
      {year:1980,team_id:"A",sponsor_id:"sp_a",sponsor_name:"AI Tobacco",tier:"major",start_year:1980,end_year:1980,duration_years:1,anual_income:3_600_000,cash_upfront:{result:600_000},monthly_fee:{result:250_000},objective_type:"performance",penalties:"-20% if no wins",bonus_win:100_000,bonus_podium:40_000,bonus_championship:500_000},
      {year:1980,team_id:"B",sponsor_id:"sp_b",sponsor_name:"AI Beer",tier:"major",start_year:1980,end_year:1980,anual_income:600_000,objective_type:"branding",penalties:"none"},
    ],
    aiTechnicalWorld:{version:1,teams:{
      A:{team_id:"A",budget:3_000_000,initial_budget:3_000_000,economy:{season_year:1980,opening_budget:3_000_000},finance_log:[]},
      B:{team_id:"B",budget:300_000,initial_budget:2_000_000,economy:{season_year:1980,opening_budget:2_000_000},finance_log:[]},
    }},
    ...overrides,
  };
}

function resultRow(key,rows){
  return {key,year:1980,gpName:key,classification:rows};
}

test("sponsor money is read the same way for every contract shape",()=>{
  assert.equal(sponsorMonthlyFee({monthly_fee:{result:250_000}}),250_000);
  assert.equal(sponsorMonthlyFee({anual_income:1_200_000,cash_upfront:{result:240_000}}),80_000);
  assert.equal(sponsorMonthlyFee({annual_income:1_200_000}),100_000);
  assert.equal(sponsorIsActiveInYear({year:1980,start_year:1980,end_year:1981},1981),true);
  assert.equal(sponsorIsActiveInYear({year:1980,start_year:1980,end_year:1981,status:"terminated"},1981),false);
  assert.equal(sponsorPenaltyShare({penalties:"-25% if no wins"}),0.25);
  assert.equal(sponsorPenaltyShare({penalties:"none"}),0);
  assert.equal(sponsorObjectiveMet({penalties:"-20% if no wins"},{wins:0}),false);
  assert.equal(sponsorObjectiveMet({penalties:"-20% if no wins"},{wins:1}),true);
  assert.equal(sponsorObjectiveMet({objective_type:"branding",satisfaction:20},{}),false);
});

test("the constructors' prize fund falls from the champion to the last team",()=>{
  const gs=world();
  const prizes=[1,2,5,10,15].map((position)=>constructorsPrizeMoney(gs,1980,position,15));
  assert.equal(prizes[0],2_500_000);
  assert.equal(prizes[4],250_000);
  for(let i=1;i<prizes.length;i+=1)assert.ok(prizes[i]<prizes[i-1]);
  const override=world({financialRules:[{year_from:1979,year_to:1985,constructors_prize_top:4_000_000,constructors_prize_last:400_000}]});
  assert.equal(constructorsPrizeMoney(override,1980,1,10),4_000_000);
});

test("budget lines add salaries, facilities and the engine supply",()=>{
  const lines=teamAnnualBudgetLines(world(),"A",1980);
  assert.equal(lines.drivers,600_000);
  assert.equal(lines.staff,240_000);
  assert.equal(lines.maintenance,120_000);
  assert.equal(lines.engine,2_400_000);
  assert.equal(lines.sponsorsMonthly,250_000);
  // Team B spends 220k a month more than its sponsor pays: 12 months to cover.
  assert.ok(projectedOperatingShortfall(world(),"B",{dateISO:"1980-01-15"})>2_000_000);
  // Team A: 280k of costs against 250k of sponsor money a month.
  assert.equal(projectedOperatingShortfall(world(),"A",{dateISO:"1980-01-15"}),360_000);
});

test("AI teams open their account with the season budget and are paid upfronts once",()=>{
  let gs=world();
  assert.equal(aiEconomyDue(gs),true);
  gs=applyAIEconomy(gs);
  const a=gs.aiTechnicalWorld.teams.A;
  assert.equal(a.economy.operating,true);
  assert.equal(a.initial_budget,8_000_000);
  // 3.0M technical seed + 5.0M to reach the season budget + 0.6M upfront.
  assert.equal(a.budget,8_600_000);
  const again=applyAIEconomy(gs);
  assert.equal(again.aiTechnicalWorld.teams.A.budget,8_600_000);
  assert.equal(aiEconomyDue(again),false);
});

test("AI teams pay salaries, facilities and engine and receive sponsor fees at month end",()=>{
  let gs=applyAIEconomy(world());
  const opening=gs.aiTechnicalWorld.teams.A.budget;
  gs=applyAIEconomy({...gs,currentDateISO:"1980-01-31"});
  const a=gs.aiTechnicalWorld.teams.A;
  const expected=250_000-(600_000+240_000+120_000+2_400_000)/12;
  assert.equal(a.budget-opening,Math.round(250_000)-50_000-20_000-10_000-200_000);
  assert.ok(Math.abs((a.budget-opening)-expected)<2);
  const closed=applyAIEconomy(gs);
  assert.equal(closed.aiTechnicalWorld.teams.A.budget,a.budget);
});

test("AI teams earn race prize money and pay their drivers' bonuses",()=>{
  let gs=applyAIEconomy(world());
  const before=gs.aiTechnicalWorld.teams.A.budget;
  gs={...gs,currentDateISO:"1980-03-03",results:[resultRow("r1",[
    {position:1,driver_id:"a1",team_id:"A",constructor_points:9},
    {position:2,driver_id:"p1",team_id:"P",constructor_points:6},
  ])]};
  assert.equal(aiEconomyDue(gs),true);
  gs=applyAIEconomy(gs);
  const a=gs.aiTechnicalWorld.teams.A;
  // 9 points x 12k + 50k win + 100k sponsor win bonus - 20k driver win bonus.
  assert.equal(a.budget-before,9*12_000+50_000+100_000-20_000);
  assert.equal(applyAIEconomy(gs).aiTechnicalWorld.teams.A.budget,a.budget);
});

test("the season close pays the title bonus and the sponsor penalties; the 1980 fund comes as 1981 commercial rights",()=>{
  let gs=applyAIEconomy(world());
  gs={
    ...gs,
    currentDateISO:"1980-05-05",
    results:[
      resultRow("r1",[{position:2,driver_id:"a1",team_id:"A",constructor_points:6}]),
      resultRow("r2",[{position:4,driver_id:"a1",team_id:"A",constructor_points:3}]),
    ],
    standings:{drivers:[{driver_id:"a1"}],teams:[
      {team_id:"A",points:9,position:1},
      {team_id:"P",points:0,position:2},
      {team_id:"B",points:0,position:3},
    ]},
  };
  gs=applyAIEconomy(gs);
  const log=gs.aiTechnicalWorld.teams.A.finance_log;
  assert.ok(!log.some((row)=>row.category==="Prize Money - Constructors"));
  assert.ok(log.some((row)=>row.category==="Sponsor - Bonus"&&row.amount===500_000));
  // No wins: the sponsor claws back 20% of 3.6M.
  assert.ok(log.some((row)=>row.category==="Sponsor - Penalty"&&row.amount===-720_000));
  const history=gs.aiTechnicalWorld.teams.A.operating_account.history;
  assert.equal(history[0].constructors_position,1);
});

test("an AI team never ends a tick in debt: the owner covers it",()=>{
  let gs=applyAIEconomy(world());
  gs={...gs,aiTechnicalWorld:{...gs.aiTechnicalWorld,teams:{...gs.aiTechnicalWorld.teams,B:{...gs.aiTechnicalWorld.teams.B,budget:-500_000}}}};
  gs=applyAIEconomy({...gs,currentDateISO:"1980-01-31"});
  const b=gs.aiTechnicalWorld.teams.B;
  assert.ok(b.budget>=0);
  assert.ok(b.finance_log.some((row)=>row.category==="Owner Support"));
});

test("the development allowance grows with sponsor money and prize money",()=>{
  let gs=applyAIEconomy(world());
  const base=aiDevelopmentAllowance(gs,"A",gs.aiTechnicalWorld.teams.A);
  assert.ok(base.allowance>0);
  assert.equal(base.spent,0);
  gs={...gs,currentDateISO:"1980-03-03",results:[resultRow("r1",[{position:1,driver_id:"a1",team_id:"A",constructor_points:9}])]};
  gs=applyAIEconomy(gs);
  const after=aiDevelopmentAllowance(gs,"A",gs.aiTechnicalWorld.teams.A);
  assert.equal(after.allowance-base.allowance,Math.round(0.5*(9*12_000+50_000)));
  assert.equal(aiDevelopmentAllowance(world(),"A",world().aiTechnicalWorld.teams.A),null);
});

test("the player pays the engine supply monthly and a 1980–1981 sponsor still pays in 1981",()=>{
  const gs=applyEconomyTick(world({currentDateISO:"1980-02-01"}));
  assert.ok(gs.financeLog.some((row)=>row.category==="Engine Supply"&&row.amount===-100_000));
  assert.ok(gs.financeLog.some((row)=>row.category==="Sponsor - Monthly"&&row.amount===100_000));

  const next=applyEconomyTick(world({activeYear:1981,currentDateISO:"1981-02-01",financeFlags:{"sp_upfront:1980:P:sp_p":true}}));
  assert.ok(next.financeLog.some((row)=>row.category==="Sponsor - Monthly"&&row.amount===100_000));
  assert.ok(!next.financeLog.some((row)=>row.category==="Sponsor - Upfront"));
});

test("an upfront booked by the Finances page is not paid twice",()=>{
  const gs=applyEconomyTick(world({
    currentDateISO:"1980-01-10",
    financeLog:[{sig:"sponsor-upfront:P:1980:sp_p",amount:240_000,type:"income"}],
  }));
  assert.ok(!gs.financeLog.some((row)=>row.category==="Sponsor - Upfront"));
});

test("the player's season close: own champion only, sponsor penalty, 1981 commercial rights announced",()=>{
  const gs=applyEconomyTick(world({
    currentDateISO:"1980-05-05",
    currentRound:1,
    results:[
      resultRow("r1",[{position:1,driver_id:"a1",team_id:"A",constructor_points:9}]),
      resultRow("r2",[{position:1,driver_id:"a1",team_id:"A",constructor_points:9}]),
    ],
    standings:{drivers:[{driver_id:"a1"}],teams:[
      {team_id:"A",points:18,position:1},
      {team_id:"P",points:0,position:2},
      {team_id:"B",points:0,position:3},
    ]},
  }));
  const categories=gs.financeLog.map((row)=>row.category);
  // The champion drives for the AI: the player pays no championship bonus.
  assert.ok(!categories.includes("Driver Bonus - Championship"));
  // The 1980 position is paid as commercial rights through 1981.
  assert.ok(!gs.financeLog.some((row)=>row.category==="Prize Money - Constructors"));
  assert.ok(gs.inbox.some((mail)=>new RegExp(`Commercial rights for 1981 \\(P2\\).*${constructorsPrizeMoney(gs,1981,2,3).toLocaleString("en-US")}`).test(mail.body)));
  // No points: the sponsor keeps 10% of 1.44M.
  assert.ok(gs.financeLog.some((row)=>row.category==="Sponsor - Penalty"&&row.amount===-144_000));
  assert.ok(gs.inbox.some((mail)=>/commercial review/.test(mail.subject)));
});

test("AI teams renew expiring sponsors at a value that follows the season",()=>{
  const gs=world({
    results:[resultRow("r1",[{position:2,driver_id:"a1",team_id:"A",constructor_points:6}])],
    standings:{drivers:[],teams:[{team_id:"A",points:6,position:1},{team_id:"P",points:0,position:2},{team_id:"B",points:0,position:3}]},
  });
  const next=sponsorContractsForNewSeason(gs,1981);
  const a=next.find((sp)=>sp.sponsor_id==="sp_a");
  // No wins: -20%.
  assert.equal(a.renewal_factor,0.8);
  assert.equal(a.anual_income,2_880_000);
  assert.equal(a.monthly_fee,200_000);
  assert.equal(a.start_year,1981);
  assert.equal(a.end_year,1981);
  // Branding deal kept (+5%) and a top-3 constructors' finish (+5%).
  const b=next.find((sp)=>sp.sponsor_id==="sp_b");
  assert.equal(b.renewal_factor,1.103);
  // The player's running deal carries over with the new season year.
  const p=next.find((sp)=>sp.sponsor_id==="sp_p");
  assert.equal(p.year,1981);
  assert.equal(p.start_year,1980);
  const ended=sponsorContractsForNewSeason(gs,1982);
  assert.ok(!ended.some((sp)=>sp.sponsor_id==="sp_p"));
});

test("every season has a sponsor market, scaled to the era",()=>{
  for(const year of [1955,1980,1995,2010]){
    const offers=generatedSponsorOffers({activeYear:year,sponsorsContracts:[]},year);
    assert.ok(offers.filter((sp)=>sp.type==="main").length>=15);
    assert.ok(offers.filter((sp)=>sp.type==="secondary").length>=10);
    // A weak team (Commercial Score 30) always finds a main and a secondary deal.
    assert.ok(offers.some((sp)=>sp.type==="main"&&sponsorEligibility(sp,30).eligible));
    assert.ok(offers.some((sp)=>sp.type==="secondary"&&sponsorEligibility(sp,30).eligible));
  }
  const value=(year)=>Math.max(...generatedSponsorOffers({},year).map((sp)=>sp.anual_income));
  assert.ok(value(1995)>value(1980)*2);
  assert.ok(value(1955)<value(1980)/3);
  // Seasons with team budgets use them: a 24M median doubles the 1980 values.
  const rich={teamBrands:[1,2,3,4,5].map((i)=>({team_id:`t${i}`,year:1980,starting_budget:24_000_000}))};
  assert.equal(sponsorEraScale(rich,1980),2);
});

test("the market drops catalogue rows without terms and sponsors other teams hold",()=>{
  const catalog=[
    {sponsor_id:"real",sponsor_name:"Real",sponsor_reputation:"Main",start_year:1975,end_year:1990,anual_income:1_500_000,objective_type:"wins"},
    {sponsor_id:"empty",sponsor_name:"No terms"},
    {sponsor_id:"held",sponsor_name:"Held",start_year:1975,end_year:1990,anual_income:900_000},
  ];
  const gs={activeYear:1985,sponsorsContracts:[{team_id:"X",sponsor_id:"held",start_year:1985,end_year:1985}]};
  const ids=sponsorMarketOffers(catalog,gs).map((sp)=>sp.sponsor_id);
  assert.ok(ids.includes("real"));
  assert.ok(!ids.includes("empty"));
  assert.ok(!ids.includes("held"));
  assert.ok(ids.some((id)=>id.startsWith("gen_1985_")));
});

test("AI teams with no sponsors sign partners from the market",()=>{
  const gs=world({
    activeYear:1995,
    currentDateISO:"1995-01-01",
    sponsorsContracts:[],
    teamBrands:[],
    teamEngines:[],
    calendar:[{round:1,race_date:"1995-03-02"}],
    contracts:[],
    staffContracts:[],
  });
  const direct=aiSponsorSignings(gs,"A",1995);
  assert.equal(direct.filter((sp)=>sp.type==="main").length,1);
  assert.equal(direct.filter((sp)=>sp.type==="secondary").length,2);

  const next=applyAIEconomy(gs);
  const signed=next.sponsorsContracts.filter((sp)=>sp.team_id==="A");
  assert.equal(signed.length,3);
  // The two AI teams never share a sponsor.
  const ids=next.sponsorsContracts.map((sp)=>sp.sponsor_id);
  assert.equal(new Set(ids).size,ids.length);
  // Upfronts are paid on the same day.
  assert.ok(next.aiTechnicalWorld.teams.A.finance_log.some((row)=>row.category==="Sponsor - Upfront"));
  // Once a season only.
  const again=applyAIEconomy({...next,currentDateISO:"1995-01-02"});
  assert.equal(again.sponsorsContracts.length,next.sponsorsContracts.length);
});
