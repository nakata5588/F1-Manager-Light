import test from "node:test";
import assert from "node:assert/strict";
import {
  applyRegulationPreview,
  regulationChangesBetween,
  seasonFinished,
  seasonReview,
  seasonReviewBlocksRollover,
} from "../src/domain/seasonReview.js";

const calendar=[1,2,3,4].map((round)=>({round,race_date:`1980-0${round+2}-15`,track_id:`tr_${round}`}));
const result=(round)=>({
  year:1980,round,
  classification:[
    {driver_id:"d1",team_id:"t1",position:round===1?1:2,points:round===1?9:6},
    {driver_id:"d2",team_id:"t1",position:4,points:3},
    {driver_id:"d3",team_id:"t2",position:round===1?2:1,points:round===1?6:9},
  ],
});

function baseState(over={}){
  return {
    activeYear:1980,
    currentDateISO:"1980-12-31",
    team:{team_id:"t1",team_name:"Player Racing"},
    teams:[{team_id:"t1",team_name:"Player Racing"},{team_id:"t2",team_name:"Rivals"}],
    drivers:[{driver_id:"d1",name:"Ana Lead"},{driver_id:"d2",name:"Bruno Second"},{driver_id:"d3",name:"Carla Rival"}],
    driverRatings:[{driver_id:"d1",current_ability:80},{driver_id:"d2",current_ability:70}],
    contracts:[
      {driver_id:"d1",team_id:"t1",role:"Main Driver",contract_start_year:1980,contract_until_year:1981,status:"active"},
      {driver_id:"d2",team_id:"t1",role:"Second Driver",contract_start_year:1980,contract_until_year:1980,status:"active"},
      {driver_id:"d3",team_id:"t2",role:"Main Driver",contract_start_year:1980,contract_until_year:1982,status:"active"},
    ],
    staffContracts:[{staff_id:"s1",team_id:"t1",role:"technical_director",contract_start_year:1980,contract_until_year:1980,status:"active"}],
    staffCore:[{staff_id:"s1",name:"Tess Director"}],
    sponsorsContracts:[
      {sponsor_id:"sp1",sponsor_name:"Win Co",team_id:"t1",start_year:1980,end_year:1980,objective_type:"wins",objective_target:3,anual_income:1000000,penalties:"-20% if no wins"},
      {sponsor_id:"sp2",sponsor_name:"Points Co",team_id:"t1",start_year:1980,end_year:1981,objective_type:"points",objective_target:10,anual_income:500000},
    ],
    calendar,
    results:calendar.map((gp)=>result(gp.round)),
    standings:{
      drivers:[{driver_id:"d3",name:"Carla Rival",points:33,position:1},{driver_id:"d1",name:"Ana Lead",points:27,position:2},{driver_id:"d2",name:"Bruno Second",points:12,position:3}],
      teams:[{team_id:"t1",team_name:"Player Racing",points:39,position:1},{team_id:"t2",team_name:"Rivals",points:33,position:2}],
    },
    finances:{opening_balance:2_000_000,season_income:1_500_000,season_spend:1_200_000,balance:2_300_000},
    financeLog:[
      {season:1980,amount:1_500_000,category:"Sponsors"},
      {season:1980,amount:-1_200_000,category:"Salaries"},
      {season:1979,amount:-999,category:"Old"},
    ],
    board:{expectation:"podiums",reputation:0.6,profile_version:2},
    inbox:[],
    ...over,
  };
}

test("the season is finished once every Grand Prix is run, and the new year waits for the review",()=>{
  const gs=baseState();
  assert.equal(seasonFinished(gs),true);
  assert.equal(seasonFinished({...gs,results:gs.results.slice(0,2),currentDateISO:"1980-04-20"}),false);
  assert.equal(seasonReviewBlocksRollover(gs,"1981-01-01"),true);
  assert.equal(seasonReviewBlocksRollover(gs,"1980-12-31"),false);
  assert.equal(seasonReviewBlocksRollover({...gs,_seasonReviewConfirmedFor:1980},"1981-01-01"),false);
  // Without a team (unemployed manager) the world rolls on by itself.
  assert.equal(seasonReviewBlocksRollover({...gs,team:null},"1981-01-01"),false);
});

test("the review shows objectives, finances, drivers and the decisions still open",()=>{
  const review=seasonReview(baseState());
  assert.equal(review.year,1980);
  assert.equal(review.nextYear,1981);
  assert.equal(review.team.position,1);
  assert.equal(review.team.wins,1);
  assert.ok(review.board.objectives.length>=2);
  assert.ok(review.board.objectives.every((o)=>typeof o.met==="boolean"));

  const winCo=review.sponsors.find((s)=>s.name==="Win Co");
  assert.equal(winCo.met,false);
  assert.equal(winCo.penalty,200_000);
  assert.equal(winCo.expires,true);
  assert.equal(review.sponsors.find((s)=>s.name==="Points Co").met,true);

  assert.equal(review.finance.net,300_000);
  assert.equal(review.finance.lines.length,2,"only this season's transactions");

  const ana=review.drivers.find((d)=>d.driver_id==="d1");
  assert.equal(ana.points,27);
  assert.equal(ana.wins,1);
  assert.equal(ana.position,2);

  const ids=review.pending.map((p)=>p.id);
  assert.ok(ids.includes("race_seats"),"second seat is empty for 1981");
  assert.equal(review.pending.find((p)=>p.id==="race_seats").severity,"critical");
  assert.ok(ids.includes("driver_d2"),"Bruno's contract ends");
  assert.ok(!ids.includes("driver_d1"),"Ana is signed for 1981");
  assert.ok(ids.includes("staff_s1"));
  assert.ok(ids.includes("sponsors"));
  assert.ok(ids.includes("next_car"));
});

test("a renewed seat clears the pending decisions",()=>{
  const gs=baseState();
  const contracts=gs.contracts.map((c)=>c.driver_id==="d2"?{...c,contract_until_year:1981}:c);
  const review=seasonReview({...gs,contracts});
  assert.ok(!review.pending.some((p)=>p.id==="race_seats"||p.id==="driver_d2"));
});

test("rule changes between seasons are listed with before and after",()=>{
  const gs=baseState();
  const changes8081=regulationChangesBetween(gs,1980,1981);
  assert.ok(changes8081.some((c)=>c.title==="Drivers' results that count"));

  const changes8384=regulationChangesBetween(gs,1983,1984);
  const refuel=changes8384.find((c)=>c.title==="Refuelling");
  assert.ok(refuel,"refuelling is banned again for 1984");
  assert.equal(refuel.from,"allowed");
  assert.equal(refuel.to,"banned");

  assert.deepEqual(regulationChangesBetween(gs,1981,1981),[]);
});

test("the regulation preview is posted once, at half distance",()=>{
  const early=baseState({results:[result(1)],currentDateISO:"1980-03-20"});
  assert.equal(applyRegulationPreview(early),early,"not before half distance");

  const half=baseState({results:[result(1),result(2)],currentDateISO:"1980-04-20"});
  const once=applyRegulationPreview(half);
  assert.equal(once.inbox.length,1);
  assert.equal(once.inbox[0].id,"regulation_preview_1980");
  assert.match(once.inbox[0].subject,/1981 regulations/);
  assert.match(once.inbox[0].body,/Drivers' results that count/);
  assert.equal(applyRegulationPreview(once),once,"only once per season");
});
