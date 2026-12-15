import test from "node:test";
import assert from "node:assert/strict";
import { inboxGroup, inboxNeedsAction, inboxPriority } from "../src/domain/inboxCategories.js";
import { advanceStopReason, applyDeadlineReminders, dueDeadlineReminders } from "../src/domain/advanceStops.js";
import { firstStepsChecklist, firstStepsPatch, firstStepsVisible, dismissFirstStepsPatch, pendingFirstSteps } from "../src/domain/firstSteps.js";
import { syncInbox } from "../src/engine/InboxEngine.js";

const calendar=[
  {round:1,race_date:"1980-03-10",gp_name:"Opening GP"},
  {round:2,race_date:"1980-05-10",gp_name:"Second GP"},
  {round:3,race_date:"1980-08-10",gp_name:"Third GP"},
  {round:4,race_date:"1980-10-10",gp_name:"Final GP"},
];

function career(over={}){
  return {
    activeYear:1980,
    currentDateISO:"1980-01-02",
    careerMeta:{started:true,sourceSeason:1980},
    team:{team_id:"t1",team_name:"Player Racing"},
    drivers:[{driver_id:"d1",name:"Ana Lead"},{driver_id:"d2",name:"Bruno Second"}],
    contracts:[
      {driver_id:"d1",team_id:"t1",role:"Main Driver",contract_start_year:1980,contract_until_year:1981,status:"active"},
      {driver_id:"d2",team_id:"t1",role:"Second Driver",contract_start_year:1980,contract_until_year:1980,status:"active"},
    ],
    staffContracts:[],
    sponsorsContracts:[],
    calendar,
    results:[],
    inbox:[],
    ...over,
  };
}

test("inbox messages are filed under the five tabs",()=>{
  assert.equal(inboxGroup({type:"GP",subject:"Brazil — Race Report"}),"race");
  assert.equal(inboxGroup({type:"DEV",subject:"Development complete — Front wing"}),"technical");
  assert.equal(inboxGroup({from:"Finance Dept.",tag:"Finance",subject:"Season 1980 — commercial review"}),"commercial");
  assert.equal(inboxGroup({tag:"Contracts",subject:"Counter-offer — Ana Lead"}),"people");
  assert.equal(inboxGroup({type:"BOARD",subject:"Board warning"}),"board");
  assert.equal(inboxGroup({type:"REGULATIONS",subject:"1981 regulations: 1 change"}),"technical");
  assert.equal(inboxGroup({subject:"Something else"}),"other");
});

test("decisions are high priority, routine reports are low",()=>{
  assert.equal(inboxPriority({subject:"Counter-offer — Ana Lead"}),"high");
  assert.equal(inboxPriority({subject:"Development complete — Rear wing"}),"high");
  assert.equal(inboxPriority({subject:"Brazil GP — Race Report"}),"low");
  assert.equal(inboxPriority({subject:"Training completed: Ana (1980-02)"}),"low");
  assert.equal(inboxPriority({subject:"Monthly Cashflow — 1980-02"}),"low");
  assert.equal(inboxPriority({subject:"Anything",action_required:true}),"high");
  assert.equal(inboxNeedsAction({subject:"Counter-offer — X",unread:true}),true);
  assert.equal(inboxNeedsAction({subject:"Counter-offer — X",unread:false}),false);
  assert.equal(inboxNeedsAction({subject:"X",action_required:true,deadline:"1980-12-31"},"1980-06-01"),true,"deadline keeps it pinned");
  assert.equal(inboxNeedsAction({subject:"X",action_required:true,deadline:"1980-12-31"},"1981-01-02"),false);
  assert.equal(inboxNeedsAction({subject:"X",action_required:true,resolved:true}),false);
});

test("an empty race seat is flagged two weeks before the Grand Prix",()=>{
  const oneDriver=career({contracts:career().contracts.slice(0,1)});
  assert.equal(dueDeadlineReminders({...oneDriver,currentDateISO:"1980-02-01"}).length,0,"too early");
  const due=dueDeadlineReminders({...oneDriver,currentDateISO:"1980-03-01"});
  const seat=due.find((m)=>m.id==="deadline_seats_1980_r1");
  assert.ok(seat);
  assert.equal(seat.deadline,"1980-03-10");
  assert.equal(inboxPriority(seat),"high");
  assert.ok(!dueDeadlineReminders({...career(),currentDateISO:"1980-03-01"}).some((m)=>m.id.startsWith("deadline_seats")));
});

test("expiring contracts get a reminder 60 days before the last race, cleared once renewed",()=>{
  const late=career({currentDateISO:"1980-08-12",results:calendar.slice(0,3).map((gp)=>({year:1980,round:gp.round,classification:[]}))});
  assert.ok(!dueDeadlineReminders({...late,currentDateISO:"1980-08-01"}).some((m)=>m.id==="deadline_drivers_1980_early"));
  const withReminder=applyDeadlineReminders(late);
  const reminder=withReminder.inbox.find((m)=>m.id==="deadline_drivers_1980_early");
  assert.ok(reminder,"Bruno's contract ends in 1980");
  assert.match(reminder.body,/Bruno Second/);
  assert.equal(applyDeadlineReminders(withReminder),withReminder,"posted only once");

  const renewed={...withReminder,contracts:withReminder.contracts.map((c)=>c.driver_id==="d2"?{...c,contract_until_year:1981}:c)};
  const cleared=applyDeadlineReminders(renewed);
  const after=cleared.inbox.find((m)=>m.id==="deadline_drivers_1980_early");
  assert.equal(after.resolved,true);
  assert.equal(inboxNeedsAction(after,"1980-08-12"),false);
});

test("the next car programme is flagged at half distance",()=>{
  const half=career({currentDateISO:"1980-05-20",results:calendar.slice(0,2).map((gp)=>({year:1980,round:gp.round,classification:[]}))});
  assert.ok(dueDeadlineReminders(half).some((m)=>m.id==="deadline_nextcar_1980"));
  const started={...half,development:{nextSeasonCar:{status:"active",overall_progress:10}}};
  assert.ok(!dueDeadlineReminders(started).some((m)=>m.id==="deadline_nextcar_1980"));
});

test("the daily inbox sync posts the reminders",()=>{
  const oneDriver=career({contracts:career().contracts.slice(0,1),currentDateISO:"1980-03-01"});
  const synced=syncInbox(oneDriver);
  assert.ok(synced.inbox.some((m)=>m.id==="deadline_seats_1980_r1"));
});

test("Continue stops on race weekends, the season review and new decisions only",()=>{
  const before=career({inbox:[{id:"a",subject:"Old"}]});
  assert.equal(advanceStopReason(before,before,{breakReason:"race_weekend"}).reason,"race_weekend");
  assert.equal(advanceStopReason(before,before,{breakReason:"season_review"}).reason,"season_review");
  const routine={...before,inbox:[{id:"b",subject:"Monthly Cashflow — 1980-02"},...before.inbox]};
  assert.equal(advanceStopReason(before,routine,{}),null);
  const decision={...before,inbox:[{id:"c",subject:"Counter-offer — Ana Lead"},...before.inbox]};
  const stop=advanceStopReason(before,decision,{});
  assert.equal(stop.reason,"inbox");
  assert.match(stop.label,/Counter-offer/);
});

test("first steps tick themselves where the game can tell, and by hand otherwise",()=>{
  const gs=career();
  const items=firstStepsChecklist(gs);
  assert.equal(items.find((i)=>i.id==="drivers").done,true);
  assert.equal(items.find((i)=>i.id==="sponsors").done,false);
  assert.equal(items.find((i)=>i.id==="development").done,false);
  assert.equal(items.find((i)=>i.id==="board").done,false);
  assert.equal(firstStepsVisible(gs),true);
  assert.ok(pendingFirstSteps(gs).length>=3);

  const ticked={...gs,...firstStepsPatch(gs,"board")};
  assert.equal(firstStepsChecklist(ticked).find((i)=>i.id==="board").done,true);

  const signed={...gs,sponsorsContracts:[{sponsor_id:"s",team_id:"t1",start_year:1980,end_year:1980}],development:{projects:[{id:"p",status:"active"}]}};
  const list=firstStepsChecklist(signed);
  assert.equal(list.find((i)=>i.id==="sponsors").done,true);
  assert.equal(list.find((i)=>i.id==="development").done,true);

  assert.equal(firstStepsVisible({...gs,...dismissFirstStepsPatch(gs)}),false,"hidden by the player");
  assert.equal(firstStepsVisible({...gs,results:[{year:1980,round:1,classification:[]}]}),false,"gone after the first GP");
  assert.equal(firstStepsVisible({...gs,activeYear:1981}),false,"only in the first season");
});
