import test from "node:test";
import assert from "node:assert/strict";
import { eraRaceAttrition } from "../src/domain/raceAttrition.js";
import { mechanicalFailureChance } from "../src/domain/carReliability.js";

test("era attrition comes from the historical archive and is smoothed over three seasons",()=>{
  const early=eraRaceAttrition(1980);
  const modern=eraRaceAttrition(2020);
  assert.ok(early.mechanical>0.3&&early.mechanical<0.45,"1980: roughly a third of starters retired mechanically");
  assert.ok(early.accident>0.1&&early.accident<0.2);
  assert.ok(modern.mechanical<0.15,"modern cars are far more reliable");
  assert.equal(eraRaceAttrition(1800).year,1950,"out-of-range years clamp to the archive");
  assert.equal(eraRaceAttrition("x"),null);
});

test("era mechanical rate is spread by reliability relative to the season average",()=>{
  const options={session:"race",eraMechanicalRate:0.36,seasonReliability:0.8};
  const average=mechanicalFailureChance({reliability:0.8},options);
  const fragile=mechanicalFailureChance({reliability:0.7},options);
  const solid=mechanicalFailureChance({reliability:0.9},options);
  assert.ok(Math.abs(average-0.36)<1e-9,"an average car gets the era rate");
  assert.ok(fragile>average&&solid<average);
  assert.ok(mechanicalFailureChance({reliability:0.3},options)<=0.75,"capped");
  // Without era data the previous model is unchanged.
  assert.ok(Math.abs(mechanicalFailureChance({reliability:0.8},{session:"race"})-0.2*0.68)<1e-9);
});
