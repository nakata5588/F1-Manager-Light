import test from "node:test";
import assert from "node:assert/strict";
// Parc fermé (setup trims sealed for the race) runs with the setup tests.
import "./parcFerme.test.js";
// Private testing (circuit knowledge carried into practice).
import "./privateTesting.test.js";
import {
  engineerSetupProposal,
  setupControlsForYear,
  setupEffects,
  setupFeedback,
  setupQuality,
  trackSetupOptimum,
} from "../src/domain/carSetup.js";

const track=(severities,id="t1")=>({trackId:id,year:1980,speedProfile:{samples:severities.map((severity)=>({severity}))}});

test("setup controls follow the era",()=>{
  assert.deepEqual(setupControlsForYear(1955),["gearing","suspension"]);
  assert.ok(setupControlsForYear(1970).includes("wing"));
  assert.ok(setupControlsForYear(1980).includes("ride_height"));
  assert.ok(!setupControlsForYear(2020).includes("gearing"));
});

test("twisty circuits want more wing and fast circuits longer gears",()=>{
  const twisty=trackSetupOptimum(track([0.6,0.7,0.5,0.6,0.4,0.6],"monaco"));
  const fast=trackSetupOptimum(track([0,0,0.05,0.3,0,0],"monza"));
  assert.ok(twisty.wing>fast.wing+20);
  assert.ok(fast.gearing>twisty.gearing+20);
});

test("an average or missing setup leaves the car unchanged; the optimum is quicker",()=>{
  const optimum=trackSetupOptimum(track([0.3,0.1,0.5,0],"x"));
  const none=setupEffects(null,optimum,1980);
  assert.equal(none.cornerMultiplier,1);
  assert.equal(none.straightMultiplier,1);
  const best=setupEffects(optimum,optimum,1980);
  assert.equal(setupQuality(optimum,optimum,1980),1);
  assert.ok(best.cornerMultiplier>1&&best.accelerationMultiplier>1);
  const bad=setupEffects({wing:100,gearing:0,suspension:0,ride_height:100},optimum,1980);
  assert.ok(bad.cornerMultiplier<1||bad.straightMultiplier<1);
});

test("wing trades top speed for corner speed",()=>{
  const optimum={wing:50,gearing:50,suspension:50,ride_height:50};
  const more=setupEffects({...optimum,wing:70},optimum,1980);
  const less=setupEffects({...optimum,wing:30},optimum,1980);
  assert.ok(more.cornerMultiplier>less.cornerMultiplier);
  assert.ok(more.straightMultiplier<less.straightMultiplier);
});

test("the engineer gets closer with more knowledge, and is repeatable",()=>{
  const optimum={wing:60,gearing:40,suspension:50,ride_height:45};
  const error=(values)=>Object.keys(values).reduce((sum,id)=>sum+Math.abs(values[id]-optimum[id]),0);
  let low=0,high=0;
  for(let i=0;i<30;i++){
    low+=error(engineerSetupProposal(optimum,1980,{knowledge:10,seed:"s"+i}));
    high+=error(engineerSetupProposal(optimum,1980,{knowledge:90,seed:"s"+i}));
  }
  assert.ok(high<low/2);
  assert.deepEqual(engineerSetupProposal(optimum,1980,{seed:"a"}),engineerSetupProposal(optimum,1980,{seed:"a"}));
});

test("driver feedback points the right way",()=>{
  const optimum={wing:50,gearing:50,suspension:50,ride_height:50};
  const feedback=setupFeedback({...optimum,wing:85},optimum,1980,{technicalFeedback:70});
  assert.equal(feedback.length,1);
  assert.equal(feedback[0].control,"wing");
  assert.equal(feedback[0].direction,"lower");
});
