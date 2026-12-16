import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_TEST_DAYS_PER_GAP,
  TEST_PROGRAMMES,
  privateTestAvailability,
  privateTestingRulesForYear,
  privateTestingState,
  runPrivateTest,
  testDayCost,
  trackTestKnowledge,
} from "../src/domain/privateTesting.js";
import { technicalKnowledgeSnapshot } from "../src/domain/technicalKnowledge.js";
import { simulateCanonicalPractice } from "../src/race2/core/PracticeSimulation.js";
import { initialPracticeRecord, PRACTICE_BASE_KNOWLEDGE } from "../src/race2/session/PracticeSessionEngine.js";

function career(year=1990,{balance=50_000_000,date=null}={}){
  return {
    saveMeta:{seed:"private-testing"},
    activeYear:year,
    currentDateISO:date||`${year}-04-01`,
    team:{team_id:"T1",budget:balance},
    finances:{balance},
    financeLog:[],
    drivers:[{driver_id:"D1",display_name:"Driver One"},{driver_id:"D2",display_name:"Driver Two"}],
    driverAttributes:{D1:{fatigue:10,confidence:50,morale:50,preparation:50}},
    raceEntryState:{entries:[{driver_id:"D1",team_id:"T1"},{driver_id:"D2",team_id:"T2"}]},
    calendar:[
      {gp_name:"First Grand Prix",track_id:"tr_a",race_date:`${year}-03-15`},
      {gp_name:"Second Grand Prix",track_id:{result:"tr_b"},race_date:`${year}-04-20`},
      {gp_name:"Third Grand Prix",track_id:"tr_c",race_date:`${year}-05-10`},
    ],
  };
}

test("testing rules follow the era: free, then a mileage cap, then banned",()=>{
  assert.deepEqual([privateTestingRulesForYear(1990).allowed,privateTestingRulesForYear(1990).max_km],[true,null]);
  assert.deepEqual([privateTestingRulesForYear(2006).allowed,privateTestingRulesForYear(2006).max_km],[true,30000]);
  assert.equal(privateTestingRulesForYear(2009).allowed,false);
  assert.ok(testDayCost(2005)>testDayCost(1980)&&testDayCost(1980)>testDayCost(1960));
});

test("a test costs money, adds mileage, circuit and technical knowledge, and tires a race driver",()=>{
  const gs=career();
  const before=technicalKnowledgeSnapshot(gs,{teamId:"T1"}).areas.chassis.level;
  const {gameState,report}=runPrivateTest(gs,{trackId:"tr_b",programmeId:"setup",days:2,driverId:"D1"});
  assert.equal(report.ok,true);
  assert.equal(gameState.finances.balance,50_000_000-report.cost-report.repair_cost);
  assert.equal(report.cost,testDayCost(1990)*2);
  assert.equal(gameState.financeLog[0].category,"Testing");
  assert.ok(report.km>0&&report.km<=TEST_PROGRAMMES.setup.kmPerDay*2);
  assert.equal(privateTestingState(gameState).km_used,report.km);
  assert.ok(trackTestKnowledge(gameState,"tr_b")>20,`${trackTestKnowledge(gameState,"tr_b")}`);
  assert.equal(trackTestKnowledge(gameState,"tr_c"),0);
  assert.ok(technicalKnowledgeSnapshot(gameState,{teamId:"T1"}).areas.chassis.level>before);
  assert.ok(gameState.driverAttributes.D1.fatigue>10);
  // Repeatable.
  assert.deepEqual(runPrivateTest(gs,{trackId:"tr_b",programmeId:"setup",days:2,driverId:"D1"}).report,report);
});

test("limits: days before each Grand Prix, the season's mileage, race weekends, budget",()=>{
  let gs=career();
  gs=runPrivateTest(gs,{trackId:"tr_b",days:MAX_TEST_DAYS_PER_GAP}).gameState;
  const again=runPrivateTest(gs,{trackId:"tr_b",days:1});
  assert.equal(again.report.ok,false);
  assert.equal(again.gameState,gs);
  // After the next Grand Prix a new gap opens.
  assert.equal(privateTestAvailability({...gs,currentDateISO:"1990-04-25"},{days:1}).allowed,true);

  const capped={...career(2006),privateTesting:{season:2006,km_used:29_900}};
  assert.equal(privateTestAvailability(capped,{days:1}).allowed,false);
  assert.equal(privateTestAvailability(career(2010),{days:1}).allowed,false);
  assert.equal(privateTestAvailability({...career(),raceWeekendState:{phase:"practice"}},{days:1}).allowed,false);
  assert.equal(privateTestAvailability(career(1990,{balance:1000}),{days:1}).allowed,false);
});

test("circuit knowledge halves each season and resets the season counters",()=>{
  const gs=runPrivateTest(career(1990),{trackId:"tr_b",programmeId:"setup",days:3}).gameState;
  const level=trackTestKnowledge(gs,"tr_b");
  const next={...gs,activeYear:1991,currentDateISO:"1991-02-01"};
  assert.ok(Math.abs(trackTestKnowledge(next,"tr_b")-level/2)<=0.1);
  assert.equal(privateTestingState(next).km_used,0);
});

test("practice starts closer and gets further at a tested circuit",()=>{
  const entrant=(driverId,trackTestKnowledge)=>({
    driverId,teamId:"T1",isPlayerTeam:true,requestedProgrammeId:"setup",carReliabilityScore:80,
    rating:{technical_feedback:70,adaptability:70,consistency:70,crash_likelihood:20},
    engineeringSupport:70,engineerRelationship:{score:60,multiplier:1},
    conditionBefore:{confidence:50,morale:50,preparation:50,fatigue:5},
    fatiguePerformancePenaltyBefore:0,reliabilityProfile:{combined_pct:85,components:[]},
    trackTestKnowledge,
  });
  const run=(knowledge)=>simulateCanonicalPractice({
    modelVersion:1,seed:"tested",weekendKey:"2000_1_test",
    trackProfile:{target:{aeroBalance:60,mechanicalGrip:70,gearing:55,cooling:50},inputs:{crash_risk:40,tyre_wear:50}},
    sessionWeather:{state:"SUNNY",rain_intensity:0,track_temp_c:30,track:{start_wetness:0,grip_index:90}},
    trackRisk:40,tyreWear:50,weatherRisk:1,weatherLearning:1,qualifyingRelevance:0.9,raceRelevance:0.8,
    entrants:[entrant("D1",knowledge)],
  }).results[0];
  const fresh=run(0),tested=run(60);
  assert.ok(tested.setup_knowledge>fresh.setup_knowledge);
  assert.ok(tested.setup_quality>=fresh.setup_quality);
  assert.ok(tested.qualifying_bonus>fresh.qualifying_bonus&&tested.race_bonus>fresh.race_bonus);

  const record=(testKnowledge)=>initialPracticeRecord({track:{year:2000}},{driverId:"D1"},{testKnowledge});
  assert.equal(record(0).knowledge,PRACTICE_BASE_KNOWLEDGE);
  assert.equal(record(55).knowledge,55);
});

test("incidents happen on about one test day in fourteen, independently each day",()=>{
  let days=0,incidents=0,allThree=0;
  for(let i=0;i<300;i++){
    const gs={...career(),saveMeta:{seed:`incident-${i}`}};
    const {report}=runPrivateTest(gs,{trackId:"tr_b",programmeId:"setup",days:3});
    days+=3;incidents+=report.incidents;
    if(report.incidents===3)allThree+=1;
  }
  const rate=incidents/days;
  assert.ok(rate>0.03&&rate<0.12,`incident rate ${rate}`);
  assert.ok(allThree<=2,`three incidents in three days ${allThree} times`);
});
