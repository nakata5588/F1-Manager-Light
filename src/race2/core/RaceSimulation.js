// src/race2/core/RaceSimulation.js
// RW8.2: deterministic fixed-step advancement for the canonical RW2 RaceState.
// RW8.3B layers pace/braking/corner dynamics onto the same fixed-step core.
// RW8.5 adds canonical physical traffic/following.
// RW8.6 adds overtaking/side-by-side battles.
// RW8.7 adds canonical tyres, fuel and temperatures.
// RW8.8 adds canonical pit-lane / pit-stop execution.
// RW8.9 applies canonical race commands before the same physics step.
// RW8.10 resolves canonical incidents, reliability failures, damage and DNF.
// RW8.11A projects canonical weather/track conditions and Race Control assessments.
// RW8.11B persists and enforces the canonical Race Control lifecycle.

import { trackSectorAtDistance, wrapTrackDistanceM } from "../track/TrackModel.js";
import { normalizeRaceStepMs } from "./RaceState.js";
import { raceAccelerationForTarget, raceDynamicsForCar } from "./RaceDynamics.js";
import { buildRaceClassification, projectCanonicalRaceTiming } from "./RaceClassification.js";
import { applyCanonicalLapTiming, canonicalOfficialRaceTimeMs, terminalOfficialRaceTimeMs } from "./RaceLapTiming.js";
import {
  enforceRaceTrafficSpacing,
  gridLaunchLateralOffsetM,
  raceTrafficContext,
} from "./RaceTraffic.js";
import { resolveSimpleRacePassing as resolveRaceOvertaking } from "./RacePassingSimple.js";
import { raceTeamOrderTrafficExclusions, resolveRaceTeamOrders } from "./RaceTeamOrders.js";
import { advanceRaceResources } from "./RaceResources.js";
import { applyAutomaticCanonicalRedFlagWork } from "./RaceRedFlagWork.js";
import { advanceRacePitStops } from "./RacePitStops.js";
import { planCanonicalPitStrategies } from "./RacePitStrategy.js";
import { applyRaceAIManagement } from "./RaceAIManager.js";
import { applyDueRaceCommands } from "./RaceCommands.js";
import { advanceRetirementTrackside, resolveRaceIncidents } from "./RaceIncidents.js";
import { resolveRacePenalties } from "./RacePenalties.js";
import { resolveRaceRadio } from "./RaceRadio.js";
import { advanceRaceConditions, trackStateFromWeatherRow } from "./RaceConditions.js";
import {
  advanceRedFlagSuspension,
  enforceRaceControlAssessment,
  neutralizeBattles,
  raceControlBlockedOvertakeSectors,
  raceControlFreezesProgress,
  raceControlOvertakingAllowed,
} from "./RaceControlLifecycle.js";

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const positive=(value,fallback=0)=>{
  const parsed=finite(value,fallback);
  return parsed>0?parsed:fallback;
};

export function raceStepMs(state){
  return normalizeRaceStepMs(state?.session?.simulation?.stepMs);
}

function lapLimitFor(state){
  const value=Number(state?.session?.lapLimit);
  return Number.isFinite(value)&&value>0?Math.round(value):null;
}

function timeToDistanceS(speedMs,accelerationMs2,distanceM,maxTimeS){
  const speed=Math.max(0,finite(speedMs,0));
  const acceleration=finite(accelerationMs2,0);
  const distance=Math.max(0,finite(distanceM,0));
  const maxTime=Math.max(0,finite(maxTimeS,0));
  if(distance<=0||maxTime<=0)return 0;

  if(Math.abs(acceleration)<1e-9){
    if(speed<=1e-9)return maxTime;
    return Math.min(maxTime,distance/speed);
  }

  const discriminant=speed*speed+2*acceleration*distance;
  if(discriminant<0)return maxTime;
  const root=Math.sqrt(discriminant);
  const candidates=[
    (-speed+root)/acceleration,
    (-speed-root)/acceleration,
  ].filter((value)=>Number.isFinite(value)&&value>=0&&value<=maxTime+1e-9);

  return candidates.length?Math.min(...candidates):maxTime;
}

// Timed sessions resolve interference themselves: no car ahead, no tow.
const NO_TRAFFIC_CONTEXT=Object.freeze({
  aheadCarId:null,gapM:null,hardGapM:null,desiredGapM:null,followRangeM:null,
  speedCeilingMs:null,
  slipstream:Object.freeze({active:false,aheadCarId:null,gapM:null,rangeM:null,strength:0,targetBonusKmh:0}),
});

function advanceCar(state,car,stepMs,{ignoreTraffic=false}={}){
  if(car?.dnf||car?.status==="dnf"||car?.status==="finished")return car;
  if(String(car?.pitState?.status??"track")!=="track")return car;
  const lengthM=positive(state?.track?.lengthM,0);
  if(lengthM<=0)return car;

  const dt=stepMs/1000;
  const dynamics=raceDynamicsForCar(state,car);
  const trafficContext=ignoreTraffic?NO_TRAFFIC_CONTEXT:raceTrafficContext(state,car,{
    excludedCarIds:raceTeamOrderTrafficExclusions(state,car),
  });
  const speedMs=Math.max(0,finite(car?.speedMs,finite(car?.speedKmh,0)/3.6));
  const freeTargetSpeedKmh=finite(dynamics?.targetSpeedKmh,null);
  const slipstreamBonusKmh=Math.max(
    0,
    finite(trafficContext?.slipstream?.targetBonusKmh,0)
  );
  const assistedTargetSpeedKmh=freeTargetSpeedKmh==null
    ?null
    :freeTargetSpeedKmh+slipstreamBonusKmh;
  const trafficTargetSpeedKmh=trafficContext?.speedCeilingMs==null
    ?null
    :Math.max(0,trafficContext.speedCeilingMs*3.6);
  const trafficLimited=trafficTargetSpeedKmh!=null&&(
    assistedTargetSpeedKmh!=null
      ?trafficTargetSpeedKmh<assistedTargetSpeedKmh-0.01
      :trafficTargetSpeedKmh<speedMs*3.6-0.01
  );
  const effectiveTargetSpeedKmh=trafficLimited
    ?Math.max(0,Math.min(
      trafficTargetSpeedKmh,
      assistedTargetSpeedKmh??trafficTargetSpeedKmh
    ))
    :assistedTargetSpeedKmh;
  const assistedAcceleration=(
    trafficLimited||slipstreamBonusKmh>0
  )
    ?raceAccelerationForTarget(state,car,effectiveTargetSpeedKmh)
    :dynamics?.accelerationMs2;
  const acceleration=Math.max(-100,Math.min(100,finite(
    assistedAcceleration,
    finite(car?.accelerationMs2,0)
  )));
  const unconstrainedNextSpeed=speedMs+acceleration*dt;
  const nextSpeedMs=Math.max(0,unconstrainedNextSpeed);
  const motionTime=acceleration<0&&unconstrainedNextSpeed<0
    ?Math.min(dt,speedMs/Math.max(1e-9,-acceleration))
    :dt;
  const deltaM=acceleration<0&&unconstrainedNextSpeed<0
    ?((speedMs+0)/2)*motionTime
    :((speedMs+nextSpeedMs)/2)*dt;
  const currentAbsolute=finite(car?.absoluteDistanceM,0);
  let nextAbsolute=Number((currentAbsolute+Math.max(0,deltaM)).toFixed(6));

  const lapLimit=lapLimitFor(state);
  const finishDistance=lapLimit==null?null:lapLimit*lengthM;
  const finished=finishDistance!=null&&nextAbsolute>=finishDistance;
  let finishTimeMs=finite(car?.finishTimeMs,null);
  if(finished){
    const remainingDistance=Math.max(0,finishDistance-currentAbsolute);
    const crossingTimeS=timeToDistanceS(speedMs,acceleration,remainingDistance,motionTime);
    finishTimeMs=Number((Math.max(0,finite(state?.simulationTimeMs,0))+crossingTimeS*1000).toFixed(3));
    nextAbsolute=Number(finishDistance.toFixed(6));
  }

  const completedLaps=Math.max(0,Math.floor(nextAbsolute/lengthM));
  const distanceAlongLapM=finished
    ?0
    :wrapTrackDistanceM(state.track,nextAbsolute)??0;
  const lap=finished
    ?lapLimit
    :completedLaps+1;
  const sector=finished
    ?3
    :(trackSectorAtDistance(state.track,distanceAlongLapM)??1);

  const battlePhase=String(car?.battle?.phase||"none");
  const lateralOffsetM=battlePhase==="none"
    ?gridLaunchLateralOffsetM(car,nextAbsolute)
    :finite(car?.lateralOffsetM,0);

  return {
    ...car,
    lap,
    completedLaps,
    sector,
    distanceAlongLapM:Number(distanceAlongLapM.toFixed(6)),
    absoluteDistanceM:nextAbsolute,
    lateralOffsetM:Number(finite(lateralOffsetM,0).toFixed(6)),
    speedMs:Number(nextSpeedMs.toFixed(6)),
    speedKmh:Number((nextSpeedMs*3.6).toFixed(6)),
    accelerationMs2:Number(acceleration.toFixed(6)),
    targetSpeedKmh:Number(finite(
      effectiveTargetSpeedKmh,
      dynamics?.targetSpeedKmh??car?.targetSpeedKmh??0
    ).toFixed(6)),
    freeTargetSpeedKmh:Number(finite(
      freeTargetSpeedKmh,
      car?.freeTargetSpeedKmh??0
    ).toFixed(6)),
    traffic:{
      aheadCarId:trafficContext?.aheadCarId??null,
      gapM:trafficContext?.gapM??null,
      hardGapM:trafficContext?.hardGapM??null,
      desiredGapM:trafficContext?.desiredGapM??null,
      followRangeM:trafficContext?.followRangeM??null,
      targetSpeedKmh:trafficLimited?Number(trafficTargetSpeedKmh.toFixed(6)):null,
      slipstreamActive:Boolean(trafficContext?.slipstream?.active),
      slipstreamAheadCarId:trafficContext?.slipstream?.aheadCarId??null,
      slipstreamRangeM:trafficContext?.slipstream?.rangeM??null,
      slipstreamStrength:Number(finite(trafficContext?.slipstream?.strength,0).toFixed(6)),
      slipstreamTargetBonusKmh:Number(slipstreamBonusKmh.toFixed(6)),
      limited:trafficLimited,
      hardLimited:false,
    },
    cornerSeverity:Number(finite(dynamics?.cornerSeverity,car?.cornerSeverity||0).toFixed(6)),
    effectiveCornerSeverity:Number(finite(dynamics?.effectiveCornerSeverity,car?.effectiveCornerSeverity||0).toFixed(6)),
    dynamicsLookaheadM:Number(finite(dynamics?.lookaheadM,car?.dynamicsLookaheadM||0).toFixed(6)),
    elapsedMs:finished
      ?finishTimeMs
      :Math.max(0,finite(car?.elapsedMs,0))+stepMs,
    finishTimeMs,
    zoneId:finished?"finish":`sector_${sector}`,
    zoneType:finished?"finish":"sector",
    status:finished?"finished":"running",
  };
}

/**
 * One car's physical step (dynamics, traffic ceiling, slipstream, motion).
 * Shared with timed sessions so practice/qualifying use the race pace model.
 */
export function advanceRaceCar(state,car,stepMs,options={}){
  return advanceCar(state,car,stepMs,options);
}

export function startRaceState(state){
  if(!state||state.status!=="ready")return state;
  const started={
    ...state,
    status:"running",
    session:{
      ...state.session,
      phase:"race",
    },
    cars:(state.cars||[]).map((car)=>
      car?.dnf
        ?{...car,status:"dnf"}
        :{...car,status:"running"}
    ),
  };
  return {...started,...projectCanonicalRaceTiming(started)};
}

function sequencedEvents(state,rawEvents=[]){
  return (rawEvents||[]).map((event,index)=>{
    const sequence=Math.max(1,Math.floor(finite(state?.nextEventSequence,1)))+index;
    return {
      id:`${state?.weekendKey??"race"}:${sequence}`,
      sequence,
      ...event,
    };
  });
}

function weatherAfterRedFlagRecovery(previous,row){
  if(!row)return previous;
  const lap=Math.max(1,Math.floor(finite(row?.lap,previous?.currentLap??1)));
  const timeline=(previous?.timeline||[]).map((item)=>
    Number(item?.lap)===lap?{...row}:item
  );
  return {
    ...(previous||{}),
    timeline,
    current:{...row},
    currentLap:lap,
    state:String(row?.state||previous?.state||"SUNNY"),
    air_temp_c:finite(row?.air_temp_c,previous?.air_temp_c??22),
    track_temp_c:finite(row?.track_temp_c,previous?.track_temp_c??30),
    rain_intensity:finite(row?.rain_intensity,previous?.rain_intensity??0),
    track_wetness:finite(row?.track_wetness,previous?.track_wetness??0),
    grip_index:finite(row?.grip_index,previous?.grip_index??60),
    visibility_index:finite(row?.visibility_index,previous?.visibility_index??100),
    spray_index:finite(row?.spray_index,previous?.spray_index??0),
    standing_water_index:finite(row?.standing_water_index,previous?.standing_water_index??0),
    raceability_index:finite(row?.raceability_index,previous?.raceability_index??100),
  };
}

function raceStepDiagnosticCars(cars=[]){
  return (cars||[]).map(car=>({
    carId:car?.carId??null,
    driverId:car?.driverId??null,
    absoluteDistanceM:finite(car?.absoluteDistanceM,null),
    distanceAlongLapM:finite(car?.distanceAlongLapM,null),
    speedMs:finite(car?.speedMs,null),
    speedKmh:finite(car?.speedKmh,null),
    accelerationMs2:finite(car?.accelerationMs2,null),
    targetSpeedKmh:finite(car?.targetSpeedKmh,null),
    freeTargetSpeedKmh:finite(car?.freeTargetSpeedKmh,null),
    lateralOffsetM:finite(car?.lateralOffsetM,null),
    status:car?.status??null,
    pitStatus:String(car?.pitState?.status??"track"),
    battle:{
      phase:String(car?.battle?.phase??"none"),
      opponentCarId:car?.battle?.opponentCarId??null,
      role:car?.battle?.role??null,
      attemptId:car?.battle?.attemptId??null,
      result:car?.battle?.result??null,
    },
    traffic:{
      aheadCarId:car?.traffic?.aheadCarId??null,
      gapM:finite(car?.traffic?.gapM,null),
      targetSpeedKmh:finite(car?.traffic?.targetSpeedKmh,null),
      slipstreamActive:Boolean(car?.traffic?.slipstreamActive),
      slipstreamAheadCarId:car?.traffic?.slipstreamAheadCarId??null,
      slipstreamTargetBonusKmh:finite(car?.traffic?.slipstreamTargetBonusKmh,0),
      limited:Boolean(car?.traffic?.limited),
    },
  }));
}

export function stepRaceState(state,{onStepDiagnostic=null,diagnosticSampleEverySteps=1}={}){
  if(!state||state.status!=="running")return state;
  const stepMs=raceStepMs(state);

  // A Red Flag freezes official race distance. The shared restart hysteresis
  // fast-forwards wall-clock conditions while cars remain stationary; movement
  // resumes only on the following canonical step.
  if(raceControlFreezesProgress(state)){
    // Race Control evaluates restart conditions first. If that evaluation
    // produces a recovered weather row, AI suspension work must see those
    // conditions before the lifecycle is locked into restart_pending.
    const suspension=advanceRedFlagSuspension(state);
    const recoveredWeather=weatherAfterRedFlagRecovery(state?.weatherState,suspension.weatherRow);
    const recoveredTrack=suspension.weatherRow
      ?trackStateFromWeatherRow(suspension.weatherRow)
      :state?.trackState;
    const workWeatherState={
      ...state,
      weatherState:recoveredWeather,
      trackState:recoveredTrack,
    };
    const workedState=applyAutomaticCanonicalRedFlagWork(workWeatherState);
    const frozenCars=neutralizeBattles(workedState.cars).map((car)=>
      car?.dnf||car?.status==="finished"
        ?car
        :{...car,speedMs:0,speedKmh:0,accelerationMs2:0,targetSpeedKmh:0}
    );
    const generatedEvents=sequencedEvents(workedState,suspension.events||[]);
    const officialRaceTimeMs=canonicalOfficialRaceTimeMs(workedState);
    const next={
      ...workedState,
      tick:Math.max(0,Math.floor(finite(state?.tick,0)))+1,
      simulationTimeMs:Math.max(0,finite(state?.simulationTimeMs,0))+stepMs,
      officialRaceTimeMs,
      session:{
        ...state.session,
        weather:recoveredWeather?.current??state?.session?.weather??null,
        raceControl:suspension.raceControlState,
        clock:{
          ...(state?.session?.clock||{}),
          elapsedMs:Math.max(0,finite(state?.session?.clock?.elapsedMs,0))+stepMs,
          officialElapsedMs:officialRaceTimeMs,
        },
      },
      cars:frozenCars,
      trackState:recoveredTrack,
      weatherState:recoveredWeather,
      raceControlState:suspension.raceControlState,
      events:[...(workedState?.events||[]),...generatedEvents],
      nextEventSequence:Math.max(1,Math.floor(finite(workedState?.nextEventSequence,1)))+generatedEvents.length,
    };
    return {...next,...projectCanonicalRaceTiming(next)};
  }

  const commands=applyDueRaceCommands(state);
  // AI teams review pace, engine and wheel-to-wheel orders once per lap.
  const strategyCars=applyRaceAIManagement(state,planCanonicalPitStrategies(state,commands.cars));
  const workingState={
    ...state,
    cars:strategyCars,
    commandQueue:commands.commandQueue,
  };
  const proposedCars=(workingState.cars||[]).map((car)=>advanceCar(workingState,car,stepMs));
  const pits=advanceRacePitStops(workingState,proposedCars,{stepMs});
  const teamOrders=resolveRaceTeamOrders(workingState,pits.cars,{stepMs});
  const postPitById=new Map((teamOrders.cars||[]).map((car)=>[car?.carId,car]));
  const interactionCars=(workingState.cars||[]).map((previous)=>{
    const postPit=postPitById.get(previous?.carId)??previous;
    const wasTrack=String(previous?.pitState?.status??"track")==="track";
    const isTrack=String(postPit?.pitState?.status??"track")==="track";
    // Cars that remain on track keep their pre-step position as the traffic
    // reference. Pit entries/rejoins use the post-pit state so availability
    // changes are immediate without weakening RW8.5 hard spacing.
    return wasTrack&&isTrack?previous:postPit;
  });
  const interactionState={
    ...workingState,
    cars:interactionCars,
    pitLaneState:pits.pitLaneState,
  };
  const overtaking=raceControlOvertakingAllowed(interactionState)
    ?resolveRaceOvertaking(interactionState,teamOrders.cars,{
      stepMs,
      blockedPairs:teamOrders.bypassPairs,
      blockedSectors:raceControlBlockedOvertakeSectors(interactionState),
    })
    :{cars:neutralizeBattles(teamOrders.cars),events:[],bypassPairs:new Set()};
  const bypassPairs=new Set([
    ...teamOrders.bypassPairs,
    ...overtaking.bypassPairs,
  ]);
  const spacedCars=enforceRaceTrafficSpacing(interactionState,overtaking.cars,{
    stepMs,
    bypassPairs,
  });
  const incidents=resolveRaceIncidents(workingState,spacedCars,overtaking.events,{stepMs});
  const conditions=advanceRaceConditions(
    workingState,
    incidents.cars,
    [...(overtaking.events||[]),...(incidents.events||[])]
  );
  const lifecycle=enforceRaceControlAssessment(
    workingState,
    conditions.raceControlState,
    incidents.cars
  );
  const conditionsState={
    ...workingState,
    cars:incidents.cars,
    trackState:conditions.trackState,
    weatherState:conditions.weatherState,
    raceControlState:lifecycle.raceControlState,
  };
  const resourceState={
    ...conditionsState,
    // Resource deltas must be measured against the canonical pre-step cars.
    // Using incidents.cars here makes previous === next and collapses deltaM to 0.
    cars:workingState.cars,
  };
  const resourceCars=advanceRaceResources(resourceState,incidents.cars,{stepMs});
  const retirementLifecycle=advanceRetirementTrackside(workingState,resourceCars);
  const postPhysicsClassification=buildRaceClassification({
    ...workingState,
    cars:retirementLifecycle.cars,
  });
  const positionByCar=new Map(
    postPhysicsClassification.map((row)=>[String(row?.carId??""),row?.position])
  );
  const timedCars=applyCanonicalLapTiming(
    state,
    retirementLifecycle.cars,
    {stepMs,positionByCar}
  );
  const stepEvents=[
    ...(commands.events||[]),
    ...(pits.events||[]),
    ...(teamOrders.events||[]),
    ...(overtaking.events||[]),
    ...(incidents.events||[]),
    ...(retirementLifecycle.events||[]),
    ...(conditions.events||[]),
    ...(lifecycle.events||[]),
  ];
  // Race stewards: investigations, time penalties and drive-throughs.
  const penalties=resolveRacePenalties(workingState,timedCars,stepEvents);
  const cars=penalties.cars;
  // Team radio for the player's cars (tyres, fuel, engine temperature).
  const radioEvents=resolveRaceRadio(state,cars);
  const rawEvents=[...stepEvents,...(penalties.events||[]),...radioEvents];
  const generatedEvents=sequencedEvents(state,rawEvents);
  const allResolved=cars.length>0&&cars.every((car)=>car?.dnf||car?.status==="dnf"||car?.status==="finished");
  const status=allResolved?"finished":"running";
  const officialRaceTimeMs=terminalOfficialRaceTimeMs(state,cars,{stepMs});

  const next={
    ...workingState,
    tick:Math.max(0,Math.floor(finite(state?.tick,0)))+1,
    simulationTimeMs:Math.max(0,finite(state?.simulationTimeMs,0))+stepMs,
    officialRaceTimeMs,
    status,
    session:{
      ...state.session,
      phase:status==="finished"?"finished":"race",
      weather:conditions.weatherState?.current??state?.session?.weather??null,
      raceControl:lifecycle.raceControlState,
      clock:{
        ...(state?.session?.clock||{}),
        elapsedMs:Math.max(0,finite(state?.session?.clock?.elapsedMs,0))+stepMs,
        officialElapsedMs:officialRaceTimeMs,
      },
    },
    cars,
    trackState:conditions.trackState,
    weatherState:conditions.weatherState,
    raceControlState:lifecycle.raceControlState,
    pitLaneState:pits.pitLaneState,
    events:[...(state?.events||[]),...generatedEvents],
    nextEventSequence:Math.max(1,Math.floor(finite(state?.nextEventSequence,1)))+generatedEvents.length,
  };
  const projectedNext={...next,...projectCanonicalRaceTiming(next)};
  if(typeof onStepDiagnostic==="function"){
    const sampleEvery=Math.max(1,Math.floor(finite(diagnosticSampleEverySteps,1)));
    const battleEvents=generatedEvents.filter(event=>
      String(event?.type||"").startsWith("overtake_")||event?.type==="contact"
    );
    const tick=Math.max(0,Math.floor(finite(state?.tick,0)));
    if(tick%sampleEvery===0||battleEvents.length>0){
      onStepDiagnostic({
        tick,
        timeMs:Math.max(0,finite(state?.simulationTimeMs,0)),
        nextTimeMs:Math.max(0,finite(projectedNext?.simulationTimeMs,0)),
        sampled:tick%sampleEvery===0,
        events:battleEvents.map(event=>({
          type:event?.type??null,
          tick:finite(event?.tick,null),
          timeMs:finite(event?.timeMs,null),
          carIds:[...(event?.carIds||[])],
          driverIds:[...(event?.driverIds||[])],
          payload:JSON.parse(JSON.stringify(event?.payload||{})),
        })),
        bypassPairs:[...bypassPairs],
        preStepCars:raceStepDiagnosticCars(state?.cars),
        afterMovementCars:raceStepDiagnosticCars(teamOrders.cars),
        afterOvertakingCars:raceStepDiagnosticCars(overtaking.cars),
        afterSpacingCars:raceStepDiagnosticCars(spacedCars),
        finalCars:raceStepDiagnosticCars(projectedNext.cars),
      });
    }
  }
  return projectedNext;
}

export function advanceRaceState(state,{steps=1,onStepDiagnostic=null,diagnosticSampleEverySteps=1}={}){
  let next=state;
  const count=Math.max(0,Math.floor(Number(steps)||0));
  for(let index=0;index<count;index+=1){
    next=stepRaceState(next,{onStepDiagnostic,diagnosticSampleEverySteps});
    if(!next||next.status==="finished")break;
  }
  return next;
}
