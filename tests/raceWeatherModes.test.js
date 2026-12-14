import test from "node:test";
import assert from "node:assert/strict";

import { teamRaceForecast } from "../src/engine/WeekendWeatherEngine.js";
import { raceWetAccidentMultiplier } from "../src/race2/core/RaceIncidents.js";
import { raceResourcePerformance, raceTyreBaseGripIndex } from "../src/race2/core/RaceResources.js";
import { RACE_ENGINE_MODES } from "../src/race2/core/RaceDriverModes.js";

const tyres=[
  {tyre_id:"hard",category:"dry",grip_index:76},
  {tyre_id:"soft",category:"dry",grip_index:82},
  {tyre_id:"inter",category:"intermediate",grip_index:66},
  {tyre_id:"wet",category:"wet",grip_index:56},
];
const carOn=(id,extra={})=>{
  const tyre=tyres.find((row)=>row.tyre_id===id);
  return {
    carId:"C1",
    tyre:{...tyre,condition:100,grip_multiplier:1,temperature_c:90,optimal_temperature_c:90},
    resources:{availableTyres:tyres,initialFuelKg:100},
    fuelKg:100,engineTemperature:90,
    ...extra,
  };
};
const track=(wetness)=>({track:{lengthM:5000},trackState:{wetness},weatherState:{track_wetness:wetness}});
const pace=(id,wetness)=>raceResourcePerformance(carOn(id),track(wetness)).paceMultiplier;

test("wet-weather tyres are rated against the dry compounds, not their dry grip",()=>{
  assert.equal(raceTyreBaseGripIndex(carOn("soft")),82);
  assert.equal(raceTyreBaseGripIndex(carOn("inter")),79);
  assert.equal(raceTyreBaseGripIndex(carOn("wet")),79);
  // Dry: slicks first. Damp: intermediates. Soaked: full wets.
  assert.ok(pace("soft",0)>pace("inter",0));
  assert.ok(pace("inter",0.45)>pace("soft",0.45));
  assert.ok(pace("wet",0.9)>pace("inter",0.9));
  assert.ok(pace("wet",0.9)>pace("soft",0.9));
});

test("a wet track is slower even on the right tyres",()=>{
  assert.ok(pace("inter",0.45)<pace("soft",0)*0.97);
  assert.ok(pace("wet",0.9)<pace("inter",0.45));
});

test("solo accidents get likelier in the wet, less for wet specialists and on the right tyres",()=>{
  const state=(wetness)=>({trackState:{wetness}});
  const driver=(wetSkill)=>({performance:{driver:{wetSkill}}});
  assert.equal(raceWetAccidentMultiplier(state(0),{...driver(65),tyre:{category:"dry"}}),1);
  const inter=raceWetAccidentMultiplier(state(0.45),{...driver(65),tyre:{category:"intermediate"}});
  const slick=raceWetAccidentMultiplier(state(0.45),{...driver(65),tyre:{category:"dry"}});
  const master=raceWetAccidentMultiplier(state(0.45),{...driver(95),tyre:{category:"intermediate"}});
  assert.ok(inter>1.5&&inter<2.2);
  assert.ok(slick>inter);
  assert.ok(master<inter);
});

test("engine push buys a clear straight-line gain for its costs",()=>{
  const push=RACE_ENGINE_MODES.push;
  assert.ok(push.straightMultiplier>=1.01);
  assert.ok(push.fuelMultiplier>1&&push.failureMultiplier>1);
});

function forecastState(segments){
  return {
    saveMeta:{seed:"forecast-test"},
    activeYear:1980,
    team:{team_id:"T1"},
    raceWeekendState:{
      gp_id:"gp",track_id:"trk",
      race_strategy:{track_snapshot:{laps:40}},
      weekend_weather:{
        forecast_team_id:"T1",
        forecast_accuracy:0.6,
        forecast_revision:2,
        sessions:{race:{id:"race",kind:"race",state:segments[0].state,segments}},
        forecasts_by_team:{T1:{forecast_accuracy:0.6,forecast_revision:2,forecast:{
          race:{session_id:"race",predicted_state:"LIGHT_RAIN",confidence_pct:60,timing:{mode:"rain_from_start",horizon_pct:0.3,uncertainty_pct:0.1}},
        }}},
      },
    },
  };
}

test("the in-race forecast counts down to the real end of the rain",()=>{
  const gs=forecastState([
    {from_pct:0,to_pct:0.5,state:"LIGHT_RAIN"},
    {from_pct:0.5,to_pct:1,state:"DRYING"},
  ]);
  const at=(lap,weather)=>teamRaceForecast(gs,{currentLap:lap,currentWeather:weather,totalLaps:40}).message;
  const early=at(5,"LIGHT_RAIN");
  const late=at(18,"LIGHT_RAIN");
  assert.match(early,/Rain expected to ease in/);
  assert.match(late,/Rain expected to ease in/);
  assert.notEqual(early,late,"the message moves with the race");
  const laps=(message)=>Number(message.match(/(\d+) lap/)[1]);
  assert.ok(laps(late)<laps(early));
  assert.match(at(25,"DRYING"),/track is drying/);
});

test("rain that lasts the whole race is called as such near the end",()=>{
  const gs=forecastState([{from_pct:0,to_pct:1,state:"LIGHT_RAIN"}]);
  assert.match(teamRaceForecast(gs,{currentLap:10,currentWeather:"LIGHT_RAIN",totalLaps:40}).message,/No sign of the rain easing/);
  assert.match(teamRaceForecast(gs,{currentLap:35,currentWeather:"LIGHT_RAIN",totalLaps:40}).message,/continue to the finish/);
});

test("approaching rain is announced from the real weather once the pre-race window has passed",()=>{
  const gs=forecastState([
    {from_pct:0,to_pct:0.6,state:"CLOUDY"},
    {from_pct:0.6,to_pct:1,state:"LIGHT_RAIN"},
  ]);
  assert.match(teamRaceForecast(gs,{currentLap:5,currentWeather:"CLOUDY",totalLaps:40}).message,/No significant rain expected/);
  assert.match(teamRaceForecast(gs,{currentLap:20,currentWeather:"CLOUDY",totalLaps:40}).message,/Rain possible in/);
});
