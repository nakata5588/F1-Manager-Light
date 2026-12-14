// src/race2/adapters/RaceViewProjection.js
// RW8.14A: one-way projection from canonical RaceState into the current Race View read model.
//
// This module deliberately contains no race physics, ordering, gap calculation or
// incident logic. It only renames / reshapes fields already owned by RaceState so
// the existing UI can be migrated without creating a second simulation model.

import { racePenaltySummary } from "../core/RacePenalties.js";

export const RACE_VIEW_PROJECTION_VERSION=1;
export const RACE_VIEW_PROJECTION_SOURCE="rw8.14_race_view_projection";

const trackGeometryProjectionCache=new WeakMap();

function projectTrackGeometry(track){
  const line=track?.racingLine;
  if(!line||typeof line!=="object")return null;
  const cached=trackGeometryProjectionCache.get(line);
  if(cached)return cached;
  const projected=Object.freeze({
    source:"canonical_track_model",
    points:structuredClone(line.points??[]),
    cumulative:structuredClone(line.cumulative??[]),
    total_length:Number(line.total_length)||0,
    source_count:Number(line.source_count)||0,
    samples_per_segment:Number(line.samples_per_segment)||0,
    parameterization:line.parameterization??null,
    straight_preservation:Boolean(line.straight_preservation),
  });
  trackGeometryProjectionCache.set(line,projected);
  return projected;
}

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const round=(value,digits=3)=>{
  const parsed=finite(value,null);
  return parsed==null?null:Number(parsed.toFixed(digits));
};

const text=(value)=>String(value??"");

function wrap01(value){
  const n=finite(value,0);
  const wrapped=((n%1)+1)%1;
  return Number(wrapped.toFixed(9));
}

function canonicalCarMap(state){
  return new Map((state?.cars||[]).map((car)=>[text(car?.carId),car]));
}

function raceViewTyre(car){
  if(!car?.tyre)return null;
  return {
    tyre_id:car.tyre.tyre_id??null,
    compound:car.tyre.compound??null,
    category:car.tyre.category??null,
    condition:finite(car.tyre.condition,null),
    temperature_c:finite(car.tyre.temperature_c,null),
    age_laps:finite(car.tyre.age_laps,null),
    optimal_temperature_c:finite(car.tyre.optimal_temperature_c,null),
  };
}

// Tyres this car may switch to at a stop (for the pit wall's Box call).
function raceViewTyreOptions(car){
  const options=Array.isArray(car?.resources?.availableTyres)?car.resources.availableTyres:[];
  return options
    .filter((row)=>row?.tyre_id)
    .map((row)=>({
      tyre_id:text(row.tyre_id),
      compound:row?.compound_name??row?.compound??null,
      category:row?.category??"dry",
    }));
}

function raceViewPitState(car){
  const pit=car?.pitState&&typeof car.pitState==="object"?car.pitState:{};
  return {
    ...pit,
    active:Boolean(pit?.active),
  };
}

function raceViewTraffic(car){
  const traffic=car?.traffic&&typeof car.traffic==="object"?car.traffic:{};
  return {
    ahead_car_id:traffic?.aheadCarId??null,
    gap_m:finite(traffic?.gapM,null),
    hard_gap_m:finite(traffic?.hardGapM,null),
    desired_gap_m:finite(traffic?.desiredGapM,null),
    follow_range_m:finite(traffic?.followRangeM,null),
    limited:Boolean(traffic?.limited),
    hard_limited:Boolean(traffic?.hardLimited),
    slipstream_active:Boolean(traffic?.slipstreamActive),
    slipstream_ahead_car_id:traffic?.slipstreamAheadCarId??null,
    slipstream_range_m:finite(traffic?.slipstreamRangeM,null),
    slipstream_strength:finite(traffic?.slipstreamStrength,0),
    slipstream_bonus_kmh:finite(traffic?.slipstreamTargetBonusKmh,0),
  };
}

// The projection runs on every live commit while the race event log only
// grows. Derived event data is extended incrementally when the new log starts
// with the previous one (same event objects), and rebuilt otherwise.
function sameEventPrefix(previous,next){
  if(!Array.isArray(previous)||!Array.isArray(next)||next.length<previous.length)return false;
  for(let index=0;index<previous.length;index+=1){
    if(previous[index]!==next[index])return false;
  }
  return true;
}

let overtakeStartCache={events:null,starts:null};

function overtakeStartEvents(state){
  const events=Array.isArray(state?.events)?state.events:[];
  const cache=overtakeStartCache;
  if(cache.events===events)return cache.starts;
  const incremental=sameEventPrefix(cache.events,events);
  const starts=incremental?new Map(cache.starts):new Map();
  for(let index=incremental?cache.events.length:0;index<events.length;index+=1){
    const event=events[index];
    if(String(event?.type||"")!=="overtake_started")continue;
    const attemptId=text(event?.payload?.attemptId);
    if(attemptId)starts.set(attemptId,event);
  }
  overtakeStartCache={events,starts};
  return starts;
}

function raceViewBattleContext(state,car,startEvents){
  const battle=car?.battle&&typeof car.battle==="object"?car.battle:{};
  const phase=String(battle?.phase||"none");
  const traffic=raceViewTraffic(car);
  const now=Math.max(0,finite(state?.simulationTimeMs,0));

  if(phase!=="none"){
    const attemptId=text(battle?.attemptId);
    const started=attemptId?startEvents.get(attemptId):null;
    const payload=started?.payload||{};
    const entryTowStrength=Math.max(0,finite(payload?.towStrength,0));
    const entryTowBonusKmh=Math.max(0,finite(payload?.towBonusKmh,0));
    const startedAtMs=finite(battle?.startedAtMs,null);
    const expiresAtMs=finite(battle?.expiresAtMs,null);
    return {
      state:phase,
      role:battle?.role??null,
      opponent_car_id:battle?.opponentCarId??null,
      side:finite(battle?.side,0),
      attempt_id:battle?.attemptId??null,
      result:battle?.result??null,
      started_at_ms:startedAtMs,
      elapsed_ms:startedAtMs==null?null:Math.max(0,now-startedAtMs),
      expires_at_ms:expiresAtMs,
      remaining_ms:expiresAtMs==null?null:Math.max(0,expiresAtMs-now),
      contact_risk_pct:finite(battle?.contactRiskPct,null),
      started_gap_m:finite(payload?.gapM,null),
      attempt_probability_pct:finite(payload?.probability,null)==null
        ?null
        :round(finite(payload?.probability,0)*100,3),
      closing_potential_kmh:finite(payload?.closingPotentialMs,null)==null
        ?null
        :round(finite(payload?.closingPotentialMs,0)*3.6,3),
      attempt_range_m:finite(payload?.attemptRangeM,null),
      track_difficulty:finite(payload?.trackDifficulty,null),
      attacker_driver_score:finite(payload?.attackerDriverScore,null),
      defender_driver_score:finite(payload?.defenderDriverScore,null),
      driver_edge:finite(payload?.driverEdge,null),
      attacker_car_score:finite(payload?.attackerCarScore,null),
      defender_car_score:finite(payload?.defenderCarScore,null),
      car_edge:finite(payload?.carEdge,null),
      attacker_score:finite(payload?.attackerScore,null),
      defender_score:finite(payload?.defenderScore,null),
      performance_edge:finite(payload?.performanceEdge,null),
      attacker_pace_mode:text(payload?.attackerPaceMode)||null,
      defender_pace_mode:text(payload?.defenderPaceMode)||null,
      strategy_edge:finite(payload?.strategyEdge,null),
      attacker_tyre_grip:finite(payload?.attackerTyreGrip,null),
      defender_tyre_grip:finite(payload?.defenderTyreGrip,null),
      tyre_grip_edge:finite(payload?.tyreGripEdge,null),
      track_phase:text(payload?.trackPhase)||null,
      corner_severity:finite(payload?.cornerSeverity,null),
      opportunity_contributions:payload?.opportunityContributions&&typeof payload.opportunityContributions==="object"
        ?{...payload.opportunityContributions}
        :null,
      slipstream_active:Boolean(traffic.slipstream_active)||entryTowStrength>0,
      slipstream_strength_pct:round(
        Math.max(finite(traffic.slipstream_strength,0),entryTowStrength)*100,
        3
      ),
      slipstream_bonus_kmh:round(
        Math.max(finite(traffic.slipstream_bonus_kmh,0),entryTowBonusKmh),
        3
      ),
      entry_tow_strength_pct:round(entryTowStrength*100,3),
      entry_tow_bonus_kmh:round(entryTowBonusKmh,3),
      gap_m:null,
    };
  }

  if(traffic.slipstream_active&&traffic.slipstream_ahead_car_id){
    return {
      state:"slipstream",
      role:"attacker",
      opponent_car_id:traffic.slipstream_ahead_car_id,
      gap_m:traffic.gap_m,
      slipstream_active:true,
      slipstream_strength_pct:round(finite(traffic.slipstream_strength,0)*100,3),
      slipstream_bonus_kmh:round(finite(traffic.slipstream_bonus_kmh,0),3),
    };
  }

  if((traffic.limited||traffic.hard_limited)&&traffic.ahead_car_id){
    return {
      state:"pressure",
      role:"attacker",
      opponent_car_id:traffic.ahead_car_id,
      gap_m:traffic.gap_m,
      slipstream_active:false,
      slipstream_strength_pct:0,
      slipstream_bonus_kmh:0,
    };
  }

  return null;
}

function damageComponents(damage){
  if(Array.isArray(damage?.damaged_components))return [...damage.damaged_components];
  if(damage?.components&&typeof damage.components==="object"){
    return Object.entries(damage.components)
      .filter(([,value])=>finite(value?.severity??value,0)>0)
      .map(([key])=>key);
  }
  return [];
}

function raceViewTrackState(state){
  const track=state?.trackState||{};
  const weather=state?.weatherState||{};
  return {
    ...track,
    weather_state:weather?.state??track?.weatherState??null,
    rain_intensity:finite(weather?.rain_intensity,finite(track?.rainIntensity,0)),
    track_wetness:finite(weather?.track_wetness,finite(track?.wetness,0)),
    grip_index:finite(weather?.grip_index,finite(track?.grip,100)),
    visibility_index:finite(weather?.visibility_index,finite(track?.visibility,100)),
    spray_index:finite(weather?.spray_index,finite(track?.spray,0)),
    standing_water_index:finite(weather?.standing_water_index,finite(track?.standingWater,0)),
    air_temp_c:finite(weather?.air_temp_c,finite(track?.airTemp,null)),
    track_temp_c:finite(weather?.track_temp_c,finite(track?.trackTemp,null)),
  };
}

function projectedEvent(event,index){
  const driverIds=Array.isArray(event?.driverIds)?event.driverIds:[];
  const carIds=Array.isArray(event?.carIds)?event.carIds:[];
  return {
    ...event,
    key:event?.key??`rw2_event_${event?.tick??0}_${index}`,
    driver_id:event?.driver_id??driverIds[0]??null,
    car_id:event?.car_id??carIds[0]??null,
    lap:finite(event?.lap,event?.payload?.lap??event?.payload?.referenceLap??null),
    sector:finite(event?.sector,event?.payload?.sector??null),
  };
}

let projectedEventsCache={events:null,projected:null};

function projectedEvents(state){
  const events=Array.isArray(state?.events)?state.events:[];
  const cache=projectedEventsCache;
  if(cache.events===events)return cache.projected;
  const incremental=sameEventPrefix(cache.events,events);
  const projected=incremental?cache.projected.slice():[];
  for(let index=projected.length;index<events.length;index+=1){
    projected.push(projectedEvent(events[index],index));
  }
  projectedEventsCache={events,projected};
  return projected;
}

// Static track data (pit lane, width) is cloned once per source object so the
// Race View receives the same object on every commit instead of a fresh copy.
const staticTrackClones=new WeakMap();

function clonedTrackData(source){
  if(!source||typeof source!=="object")return null;
  let clone=staticTrackClones.get(source);
  if(!clone){
    clone=structuredClone(source);
    staticTrackClones.set(source,clone);
  }
  return clone;
}

export function projectRaceStateToRaceView(state){
  if(!state||typeof state!=="object")throw new TypeError("RaceState is required");

  const lengthM=Math.max(0,finite(state?.track?.lengthM,0));
  const cars=canonicalCarMap(state);
  const battleStarts=overtakeStartEvents(state);
  const classification=(state?.classification||[]).map((row,index)=>{
    const car=cars.get(text(row?.carId))||{};
    const distanceAlongLapM=Math.max(
      0,
      finite(row?.distanceAlongLapM,finite(car?.distanceAlongLapM,0))
    );
    const progress=lengthM>0?wrap01(distanceAlongLapM/lengthM):0;
    const retired=Boolean(car?.dnf||car?.status==="dnf"||row?.status==="dnf");
    const retirementTrackside=retired&&car?.retirement?.trackside
      ?structuredClone(car.retirement.trackside)
      :null;
    const parkedTrackside=Boolean(
      retirementTrackside&&
      retirementTrackside.status==="parked"&&
      retirementTrackside.visible!==false
    );

    return {
      position:finite(row?.position,index+1),
      driver_id:row?.driverId??car?.driverId??null,
      team_id:row?.teamId??car?.teamId??null,
      car_id:row?.carId??car?.carId??null,
      grid_position:finite(car?.gridPosition,null),
      grid_start_offset_m:finite(car?.gridStartOffsetM,null),
      grid_lane_offset_m:finite(car?.gridLaneOffsetM,null),
      position_gain:finite(car?.gridPosition,null)==null
        ?0
        :finite(car?.gridPosition,0)-finite(row?.position,index+1),
      previous_lap_position:finite(
        row?.previousLapPosition,
        finite(car?.previousLapPosition,null)
      ),
      last_lap_position:finite(
        row?.lastLapPosition,
        finite(car?.lastLapPosition,finite(car?.gridPosition,null))
      ),
      position_change_last_lap:finite(
        row?.positionChangeLastLap,
        finite(car?.positionChangeLastLap,0)
      ),
      lap:finite(row?.lap,finite(car?.lap,null)),
      laps_completed:finite(row?.completedLaps,finite(car?.completedLaps,0)),
      sector:finite(row?.sector,finite(car?.sector,null)),
      status:retired?"DNF":text(row?.status||car?.status||"running").toUpperCase(),
      retired,
      retirement_reason:car?.retirement?.reason??null,
      incident_lap:retired?finite(car?.lap,null):null,
      incident_sector:retired?finite(car?.sector,null):null,
      gap_to_leader_ms:finite(row?.gapToLeaderMs,null),
      gap_to_previous_ms:finite(row?.intervalMs,null),
      interval_ms:finite(row?.intervalMs,null),
      laps_behind:finite(row?.lapsBehind,0),
      timing_basis:row?.timingBasis??null,
      finish_time_ms:finite(row?.finishTimeMs,null),
      last_lap_ms:finite(row?.lastLapMs,finite(car?.lastLapMs,null)),
      previous_lap_ms:finite(row?.previousLapMs,finite(car?.previousLapMs,null)),
      last_lap_delta_ms:finite(row?.lastLapDeltaMs,finite(car?.lastLapDeltaMs,null)),
      best_lap_ms:finite(row?.bestLapMs,finite(car?.bestLapMs,null)),
      best_lap_number:finite(row?.bestLapNumber,finite(car?.bestLapNumber,null)),
      sector_1_ms:finite(row?.sector1Ms,finite(car?.sector1Ms,null)),
      sector_2_ms:finite(row?.sector2Ms,finite(car?.sector2Ms,null)),
      sector_3_ms:finite(row?.sector3Ms,finite(car?.sector3Ms,null)),
      absolute_distance_m:finite(row?.absoluteDistanceM,finite(car?.absoluteDistanceM,0)),
      distance_along_lap_m:distanceAlongLapM,
      visual_track_progress:progress,
      speed_kmh:finite(car?.speedKmh,0),
      speed_ms:finite(car?.speedMs,0),
      lateral_offset_m:parkedTrackside
        ?finite(retirementTrackside?.lateralOffsetM,finite(car?.lateralOffsetM,0))
        :finite(car?.lateralOffsetM,0),
      retirement_trackside:retirementTrackside,
      current_pace:car?.resources?.paceMode??null,
      planned_stop_lap:finite(car?.resources?.strategy?.plannedStopLap,null),
      pit_plan:car?.resources?.strategy?.pitPlan??null,
      next_tyre_id:car?.resources?.strategy?.nextTyreId??null,
      pit_window:car?.resources?.strategy?.forecast?.pit_window
        ?{...car.resources.strategy.forecast.pit_window}
        :finite(car?.resources?.strategy?.plannedStopLap,null)==null
          ?null
          :{
            from_lap:finite(car?.resources?.strategy?.plannedStopLap,null),
            to_lap:finite(car?.resources?.strategy?.plannedStopLap,null),
          },
      pit_rejoin_position:finite(car?.resources?.strategy?.forecast?.pit_rejoin_position,null),
      pit_rejoin_best:finite(car?.resources?.strategy?.forecast?.pit_rejoin_best,null),
      pit_rejoin_worst:finite(car?.resources?.strategy?.forecast?.pit_rejoin_worst,null),
      pit_rejoin_traffic_count:finite(car?.resources?.strategy?.forecast?.pit_rejoin_traffic_count,null),
      projected_finish_position:finite(car?.resources?.strategy?.forecast?.projected_finish_position,null),
      projected_finish_best:finite(car?.resources?.strategy?.forecast?.projected_finish_best,null),
      projected_finish_worst:finite(car?.resources?.strategy?.forecast?.projected_finish_worst,null),
      projection_confidence_pct:finite(car?.resources?.strategy?.forecast?.projection_confidence_pct,null),
      strategy_forecast:car?.resources?.strategy?.forecast
        ?structuredClone(car.resources.strategy.forecast)
        :null,
      tyre:raceViewTyre(car),
      tyre_options:raceViewTyreOptions(car),
      fuel_kg:finite(car?.fuelKg,null),
      engine_temperature:finite(car?.engineTemperature,null),
      damage_state:car?.damage??null,
      damage_severity:car?.damage?.severity??(damageComponents(car?.damage).length?"minor":"none"),
      damaged_components:damageComponents(car?.damage),
      damage_pace_loss_s_per_lap:finite(car?.damage?.pace_loss_s_per_lap,0),
      pit_state:raceViewPitState(car),
      pit_count:(Array.isArray(car?.pitState?.history)?car.pitState.history.length:0)+
        (car?.pitState?.active&&!car?.pitState?.completed&&!car?.pitState?.service?.drive_through?1:0),
      drive_through_active:Boolean(car?.pitState?.active&&car?.pitState?.service?.drive_through),
      ...(()=>{
        const summary=racePenaltySummary(car);
        return {
          penalty_time_s:summary.time_s,
          drive_through_pending:summary.drive_through_pending,
          under_investigation:summary.under_investigation,
          penalties:summary.penalties,
        };
      })(),
      traffic:raceViewTraffic(car),
      battle:car?.battle??null,
      battle_context:raceViewBattleContext(state,car,battleStarts),
      team_order:car?.commands?.teamOrder
        ?{...car.commands.teamOrder}
        :null,
      engine_mode:text(car?.resources?.engineMode)||"normal",
      battle_mode:text(car?.commands?.battleMode)||"normal",
      hold_position:Boolean(car?.commands?.holdPosition),
      // A player pit call that can still be withdrawn (car not in the pit lane).
      pit_call:text(car?.resources?.strategy?.pitPlan)==="command"&&!car?.pitState?.active
        ?{
          lap:finite(car?.resources?.strategy?.plannedStopLap,null),
          tyre_id:car?.resources?.strategy?.tyreChangeRequested?car?.resources?.strategy?.nextTyreId??null:null,
          repair_components:car?.resources?.strategy?.repairComponentsRequested||[],
        }
        :null,
    };
  });

  const leader=classification[0]||null;
  const pitStates={};
  for(const car of state?.cars||[]){
    const key=text(car?.driverId)||text(car?.carId);
    if(key)pitStates[key]=raceViewPitState(car);
  }

  return {
    engine_version:state?.engineVersion??"rw2",
    source:RACE_VIEW_PROJECTION_SOURCE,
    projection_version:RACE_VIEW_PROJECTION_VERSION,
    canonical_tick:Math.max(0,Math.floor(finite(state?.tick,0))),
    canonical_time_ms:Math.max(0,finite(state?.simulationTimeMs,0)),
    track_length_m:lengthM,
    track_geometry:projectTrackGeometry(state?.track),
    track_width:clonedTrackData(state?.track?.width),
    pit_lane:clonedTrackData(state?.track?.pitLane),
    status:state?.status??"ready",
    current_lap:finite(leader?.lap,1),
    current_sector:finite(leader?.sector,1),
    total_laps:finite(state?.session?.lapLimit,null),
    current_control:text(state?.raceControlState?.mode||"GREEN").toUpperCase(),
    last_weather:state?.weatherState?.state??state?.weatherState?.current?.state??"SUNNY",
    track_state:raceViewTrackState(state),
    race_control_state:state?.raceControlState?{
      ...state.raceControlState,
      assessment:state.raceControlState?.assessment
        ?{...state.raceControlState.assessment}
        :state.raceControlState?.assessment??null,
      redFlagLifecycle:state.raceControlState?.redFlagLifecycle
        ?structuredClone(state.raceControlState.redFlagLifecycle)
        :state.raceControlState?.redFlagLifecycle??null,
    }:null,
    timing_summary:state?.timingState??null,
    pending_commands:(state?.commandQueue||[]).map((command)=>({
      ...command,
      payload:command?.payload?{...command.payload}:command?.payload,
    })),
    classification,
    pit_states:pitStates,
    events:projectedEvents(state),
  };
}
