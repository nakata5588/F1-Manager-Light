import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { retireLegacyRaceWeekend } from "../src/domain/raceWeekendResume.js";
import { raceWeekendUsesCanonicalRuntime } from "../src/race2/gateway/RaceWeekendRuntimeGateway.js";

const legacyRaceWeekend={
  phase:"race",
  active_session_id:"race",
  sessions:[{id:"race",type:"race",status:"pending"}],
  qualifying:{classification:[{driver_id:"d_1",position:1}]},
  startingGrid:{rows:[{driver_id:"d_1",team_id:"t_1",grid:1}]},
  race_strategy:{selections:{d_1:{start_tyre_id:"soft"}}},
  live_race:{status:"running",current_lap:12,current_sector:2,classification:[{driver_id:"d_1",position:1}]},
};

test("a Legacy weekend from an old save moves to RW2 and drops the Legacy live race",()=>{
  const retired=retireLegacyRaceWeekend(legacyRaceWeekend);
  assert.equal(retired.engine_version,"rw2");
  assert.equal(Object.hasOwn(retired,"live_race"),false);
  assert.equal(retired.phase,"race");
  assert.deepEqual(retired.sessions,legacyRaceWeekend.sessions);
  assert.deepEqual(retired.qualifying,legacyRaceWeekend.qualifying);
  assert.deepEqual(retired.startingGrid,legacyRaceWeekend.startingGrid);
  assert.deepEqual(retired.race_strategy,legacyRaceWeekend.race_strategy);
  assert.deepEqual(retired.legacy_engine_retired,{from_engine:"legacy",phase:"race",live_race_discarded:true});
  // The race then restarts from its starting grid on the canonical RW2 runtime.
  assert.equal(raceWeekendUsesCanonicalRuntime({raceWeekendState:retired}),true);
});

test("an explicit Legacy engine stamp is retired the same way",()=>{
  const retired=retireLegacyRaceWeekend({phase:"qualifying",engine_version:"legacy",sessions:[]});
  assert.equal(retired.engine_version,"rw2");
  assert.deepEqual(retired.legacy_engine_retired,{from_engine:"legacy",phase:"qualifying",live_race_discarded:false});
});

test("RW2 weekends and empty states are left untouched",()=>{
  const rw2={phase:"race",engine_version:"rw2",canonical_race_runtime:{state:{status:"running"}}};
  assert.equal(retireLegacyRaceWeekend(rw2),rw2);
  assert.equal(retireLegacyRaceWeekend(null),null);
  assert.equal(retireLegacyRaceWeekend(undefined),null);
});

test("loaded saves go through the Legacy retirement and the Legacy engine is gone",async()=>{
  const persistence=await fs.readFile(new URL("../src/state/storePersistence.js",import.meta.url),"utf8");
  assert.match(persistence,/normalizeRaceWeekendResumeState\(retireLegacyRaceWeekend\(saved\?\.raceWeekendState\)\)/);
  for(const removed of [
    "../src/engine/LiveRaceEngine.js",
    "../src/engine/RedFlagWorkEngine.js",
    "../src/components/race/Track2DView.jsx",
  ]){
    await assert.rejects(fs.access(new URL(removed,import.meta.url)),removed+" should be removed");
  }
  const actions=await fs.readFile(new URL("../src/state/raceWeekendActions.js",import.meta.url),"utf8");
  assert.equal(actions.includes("startLiveRace("),false);
  assert.equal(actions.includes("advanceLiveRaceSectorSession"),false);
  assert.equal(actions.includes("restartLiveRaceFromRedFlagSession"),false);
});
