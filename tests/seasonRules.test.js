import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  financeEraDefaults,
  raceControlRulesForYear,
  seasonContractRules,
  seasonFinancialRules,
  seasonRaceRules,
  seasonRules,
  setupControlsForYear,
} from "../src/domain/seasonRules.js";
import { raceControlRulesForYear as engineRaceControl } from "../src/engine/RaceControlEngine.js";
import { raceStrategyRulesForYear } from "../src/engine/RaceStrategyEngine.js";
import { redFlagWorkPolicyForYear } from "../src/engine/RedFlagLifecycleEngine.js";
import { pitRefuelServiceSecondsForYear } from "../src/domain/racePitModel.js";
import { staffSalaryBounds } from "../src/domain/staffMarket.js";
import { effectiveContractRule } from "../src/domain/driverTransfers.js";
import { minimumF1ContractAge } from "../src/domain/driverEligibility.js";
import { racePrizeMoney } from "../src/domain/teamEconomy.js";

const DATA={
  financialRules:[
    {year_from:1979,year_to:1985,min_salary_driver:80_000,max_salary_driver:800_000,min_salary_staff:40_000,max_salary_staff:300_000,prize_money_per_point:12_000,win_bonus:50_000},
    {year_from:2004,year_to:2005,min_salary_driver:200_000,max_salary_driver:4_000_000,min_salary_staff:100_000,max_salary_staff:1_200_000,prize_money_per_point:25_000,win_bonus:100_000},
  ],
};

test("every season from 1950 has complete rules",()=>{
  for(let year=1950;year<=2030;year+=1){
    const rules=seasonRules({},year);
    assert.equal(rules.year,year);
    assert.ok(rules.championship.racePoints.length>=5,`${year} points`);
    assert.ok(rules.race.era_id,`${year} race era`);
    assert.ok(rules.raceControl.era_id,`${year} race control`);
    assert.ok(rules.setup.controls.length>=2,`${year} setup`);
    for(const key of ["prize_money_per_point","win_bonus","min_salary_driver","max_salary_driver","min_salary_staff","max_salary_staff","prize_fund_top","prize_fund_last","sponsor_scale","reference_driver_salary"]){
      assert.ok(Number(rules.finance[key])>0,`${year} finance ${key}`);
    }
    assert.ok(rules.finance.max_salary_driver>=rules.finance.min_salary_driver);
    assert.ok(rules.contracts.max_length_y>=rules.contracts.min_length_y);
  }
});

test("money grows from era to era",()=>{
  const years=[1955,1965,1975,1980,1990,2000,2006];
  for(let i=1;i<years.length;i+=1){
    const before=financeEraDefaults(years[i-1]);
    const after=financeEraDefaults(years[i]);
    assert.ok(after.max_salary_driver>before.max_salary_driver,`${years[i]} salaries`);
    assert.ok(after.prize_fund_top>before.prize_fund_top,`${years[i]} prize fund`);
  }
});

test("season data overrides the era defaults field by field",()=>{
  const y1980=seasonFinancialRules(DATA,1980);
  assert.equal(y1980.source,"season_data");
  assert.equal(y1980.prize_money_per_point,12_000);
  assert.equal(y1980.prize_fund_top,2_500_000);
  const y2004=seasonFinancialRules(DATA,2004);
  assert.equal(y2004.max_salary_driver,4_000_000);
  const y1995=seasonFinancialRules(DATA,1995);
  assert.equal(y1995.source,"era_defaults");
  assert.ok(y1995.prize_money_per_point>0);
  const custom=seasonFinancialRules({financialRules:[{year_from:1980,year_to:1980,constructors_prize_top:5_000_000}]},1980);
  assert.equal(custom.prize_fund_top,5_000_000);
});

test("refuelling follows the era unless the season data says otherwise",()=>{
  assert.equal(seasonRaceRules({},1980).refuelling_allowed,false);
  assert.equal(seasonRaceRules({},1982).refuelling_allowed,true);
  assert.equal(seasonRaceRules({},1990).refuelling_allowed,false);
  assert.equal(seasonRaceRules({},2000).dry_specification_locked,true);
  assert.equal(seasonRaceRules({},2001).dry_specification_locked,false);
  assert.equal(seasonRaceRules({},2010).refuelling_allowed,false);
  const override=seasonRaceRules({rules:[{year:1980,refueling_allowed:true}]},1980);
  assert.equal(override.refuelling_allowed,true);
  assert.equal(override.rules_source,"season_rules");
});

test("engines read their rules from seasonRules",()=>{
  for(const year of [1975,1993,2015,2026]){
    assert.deepEqual(engineRaceControl(year),raceControlRulesForYear(year));
    assert.deepEqual(raceStrategyRulesForYear(year,{}),seasonRaceRules({},year));
  }
  assert.equal(redFlagWorkPolicyForYear(2021).id,"restricted_accident_work");
  assert.equal(redFlagWorkPolicyForYear(2000).id,"broad_suspension_work");
  assert.equal(redFlagWorkPolicyForYear(1980).id,"historic_restart_service");
  assert.equal(pitRefuelServiceSecondsForYear(1982),9);
  assert.equal(pitRefuelServiceSecondsForYear(1994),6);
  assert.deepEqual(setupControlsForYear(2014),["wing","suspension","ride_height","brake_balance","differential"]);
});

test("salary bounds, contracts and prize money use the season's rules",()=>{
  assert.deepEqual(staffSalaryBounds({...DATA,activeYear:2004}),{min:100_000,max:1_200_000});
  assert.deepEqual(staffSalaryBounds({...DATA,activeYear:1980}),{min:40_000,max:300_000});
  const contract=effectiveContractRule({activeYear:1995});
  assert.equal(contract.buyout_allowed,true);
  assert.equal(contract.max_length_y,4);
  assert.equal(minimumF1ContractAge({activeYear:1995}),18);
  assert.equal(seasonContractRules({dbContractRules:[{year_from:1990,year_to:1999,min_driver_age:17}]},1995).min_driver_age,17);
  // 1995 had no prize money before: 10 points and a win now pay.
  const prize=racePrizeMoney({},1995,[{team_id:"T",position:1,constructor_points:10}],"T");
  assert.equal(prize.amount,10*22_000+90_000);
});

test("regulation engines carry no era tables of their own",()=>{
  const files=[
    "src/engine/RaceStrategyEngine.js",
    "src/engine/RaceControlEngine.js",
    "src/engine/RedFlagLifecycleEngine.js",
    "src/domain/racePitModel.js",
    "src/domain/carSetup.js",
    "src/domain/driverContracts.js",
    "src/domain/staffMarket.js",
    "src/domain/driverTransfers.js",
    "src/domain/driverEligibility.js",
    "src/domain/teamEconomy.js",
    "src/domain/sponsorMarket.js",
  ];
  const pattern=/(year|Year)[A-Za-z_]*\)?\s*(<=|>=|<|>)\s*(19|20)\d{2}/;
  for(const file of files){
    const source=fs.readFileSync(new URL(`../${file}`,import.meta.url),"utf8");
    assert.ok(!pattern.test(source),`${file} has an era threshold`);
  }
});
