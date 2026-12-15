// src/pages/RaceWeekend.jsx
// Race Weekend page: state, effects and actions of the weekend, and the
// navigation between its windows. Each window is a panel in ./raceWeekend/.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useGame } from "../state/GameStore.js";
import { raceForecastForTeam, teamRaceForecast } from "../engine/WeekendWeatherEngine.js";
import { RACE_PLAYBACK_SPEEDS, racePlaybackCanRun, racePlaybackDelayForRemainingRatio, racePlaybackDelayMs, racePlaybackRemainingRatioAfterElapsed, raceReferenceSectorMs } from "../domain/racePlayback.js";
import { RACE_VIEW_PLAYBACK_SPEEDS, canonicalRaceViewElapsedMs, createCanonicalRaceViewFrameClock } from "../race2/runtime/RaceViewPlayback.js";
import { batchCanonicalRaceAttentionEvents, canonicalRaceFlagNotice, presentCanonicalRaceEvent } from "../race2/presentation/RaceEventPresenter.js";
import { raceWeekendCanonicalView, raceWeekendUsesCanonicalRuntime } from "../race2/gateway/RaceWeekendRuntimeGateway.js";
import { driverFormSnapshot } from "../domain/driverForm.js";
import { raceWeekendCanFinalizeLiveRace, raceWindowForWeekend } from "../domain/raceWeekendResume.js";
import { Pause, Play } from "lucide-react";
import { STEPS, collectionRows, phaseIndex, driverObject, forecastRaceWindows, liveEventText, raceEventLabel, batchRaceEvents, controlNotice } from "./raceWeekend/format.jsx";
import OverviewPanel from "./raceWeekend/OverviewPanel.jsx";
import PracticeLivePanel from "./raceWeekend/PracticeLivePanel.jsx";
import PracticeSummaryPanel from "./raceWeekend/PracticeSummaryPanel.jsx";
import QualifyingPanels from "./raceWeekend/QualifyingPanels.jsx";
import QualifyingRecapPanel from "./raceWeekend/QualifyingRecapPanel.jsx";
import RaceStrategyPanel from "./raceWeekend/RaceStrategyPanel.jsx";
import RaceLivePanel from "./raceWeekend/RaceLivePanel.jsx";
import RaceFeedPanel from "./raceWeekend/RaceFeedPanel.jsx";
import RaceTimingPanel from "./raceWeekend/RaceTimingPanel.jsx";
import RaceGridPanel from "./raceWeekend/RaceGridPanel.jsx";
import ClassificationPanel from "./raceWeekend/ClassificationPanel.jsx";
import RaceEventModal from "./raceWeekend/RaceEventModal.jsx";

export default function RaceWeekend(){
  const navigate=useNavigate();
  const gs=useGame((s)=>s.gameState);
  const runPractice=useGame((s)=>s.completeRaceWeekendPractice);
  const runManagedStint=useGame((s)=>s.runManagedPracticeStint);
  const advanceManagedMinute=useGame((s)=>s.advanceManagedPracticeMinute);
  const repairManagedCar=useGame((s)=>s.repairManagedPracticeCar);
  const setPracticeProgramme=useGame((s)=>s.setRaceWeekendPracticeProgramme);
  const setRaceStrategy=useGame((s)=>s.setRaceWeekendStrategy);
  const runQualifying=useGame((s)=>s.completeRaceWeekendQualifying);
  const runRace=useGame((s)=>s.completeRaceWeekendRace);
  const startLiveRace=useGame((s)=>s.startRaceWeekendLiveRace);
  const advanceLiveRace=useGame((s)=>s.advanceRaceWeekendLiveRace);
  const advanceLiveRaceSector=useGame((s)=>s.advanceRaceWeekendLiveRaceSector);
  const advanceLivePitClock=useGame((s)=>s.advanceRaceWeekendLivePitClock);
  const advanceCanonicalRaceElapsed=useGame((s)=>s.advanceRaceWeekendElapsed);
  const invalidateCanonicalPlaybackAdvance=useGame((s)=>s.invalidateRaceWeekendPlaybackAdvance);
  const autosimCanonicalRace=useGame((s)=>s.autosimRaceWeekendRace);
  const setLiveCommand=useGame((s)=>s.setRaceWeekendLiveCommand);
  const cancelLiveCommand=useGame((s)=>s.cancelRaceWeekendLiveCommand);
  const setRedFlagTyre=useGame((s)=>s.setRaceWeekendRedFlagTyre);
  const repairRedFlagDamage=useGame((s)=>s.repairRaceWeekendRedFlagDamage);
  const setRedFlagStrategy=useGame((s)=>s.setRaceWeekendRedFlagStrategy);
  const fastForwardLiveRaceRestart=useGame((s)=>s.fastForwardRaceWeekendLiveRaceRestart);
  const restartLiveRace=useGame((s)=>s.restartRaceWeekendLiveRace);
  const continueWeekend=useGame((s)=>s.continueRaceWeekendSession);
  const advance=useGame((s)=>s.advanceOneDayUntilBreak);
  const pushToast=useGame((s)=>s.pushToast);
  const [busy,setBusy]=useState(false);
  const [practiceClockRunning,setPracticeClockRunning]=useState(false);
  const [practiceClockSpeed,setPracticeClockSpeed]=useState(1);
  const [practiceActiveDrivers,setPracticeActiveDrivers]=useState([]);
  const [practiceHistoryExpanded,setPracticeHistoryExpanded]=useState({});
  const [practiceClockOffsetSec,setPracticeClockOffsetSec]=useState(0);
  const practiceClockAccumulatedRef=useRef(0);
  const [activeWindow,setActiveWindow]=useState("overview");
  const [liveTimingMode,setLiveTimingMode]=useState("overall");
  const [selectedLiveDriverId,setSelectedLiveDriverId]=useState("");
  const [selectedRaceEvent,setSelectedRaceEvent]=useState(null);
  const [racePlaying,setRacePlaying]=useState(false);
  const [racePlaybackSpeed,setRacePlaybackSpeed]=useState(1);
  const [raceAutoPaused,setRaceAutoPaused]=useState(false);
  const lastAutoPopupKey=useRef(null);
  const lastCanonicalPopupSequence=useRef(null);
  const racePlaybackRemainingRatioRef=useRef(1);
  const racePlaybackTimerStateRef=useRef(null);
  const racePlaybackActivatedRef=useRef(false);
  const canonicalRaceFrameClockRef=useRef(null);
  if(!canonicalRaceFrameClockRef.current)canonicalRaceFrameClockRef.current=createCanonicalRaceViewFrameClock();

  const weekend=gs?.raceWeekendState;
  useEffect(()=>{
    if(!practiceClockRunning||weekend?.phase!=="practice")return undefined;
    let advancing=false;
    const timer=window.setInterval(async()=>{
      if(advancing)return;
      practiceClockAccumulatedRef.current+=practiceClockSpeed;
      setPracticeClockOffsetSec(practiceClockAccumulatedRef.current);
      if(practiceClockAccumulatedRef.current<60)return;
      advancing=true;
      practiceClockAccumulatedRef.current-=60;
      try{
        const state=await advanceManagedMinute(practiceActiveDrivers);
        if(!state||state.elapsed_minutes>=state.duration_minutes)setPracticeClockRunning(false);
      }catch(error){console.error("[Practice] clock advancement failed",error);setPracticeClockRunning(false);}
      finally{advancing=false;}
    },1000);
    return ()=>window.clearInterval(timer);
  },[practiceClockRunning,practiceClockSpeed,practiceActiveDrivers,weekend?.phase,advanceManagedMinute]);
  const usesCanonicalRaceRuntime=raceWeekendUsesCanonicalRuntime(gs);
  const drivers=gs?.drivers||[];
  const teams=gs?.teams||[];
  const playerTeamId=String(gs?.team?.team_id??gs?.team?.id??"");
  const playerEntrants=collectionRows(weekend?.entrants).filter((row)=>String(row?.team_id??"")===playerTeamId&&row?.driver_id);
  const playerDriverIds=playerEntrants.map((row)=>String(row?.driver_id||"")).filter(Boolean);
  const playbackSpeeds=usesCanonicalRaceRuntime?RACE_VIEW_PLAYBACK_SPEEDS:RACE_PLAYBACK_SPEEDS;
  const selectedPlayerEntry=playerEntrants.find((row)=>String(row?.driver_id||"")===String(selectedLiveDriverId||""))||null;
  const practiceResults=collectionRows(weekend?.practice?.results);
  const playerPracticeResults=practiceResults.filter((row)=>String(row?.team_id??"")===playerTeamId);
  const currentIndex=phaseIndex(weekend?.phase);
  const classification=collectionRows(weekend?.qualifying?.classification);
  const startingGridRows=collectionRows(weekend?.startingGrid?.rows??weekend?.startingGrid??weekend?.grid);
  const qualifyingSessions=collectionRows(weekend?.sessions).filter((row)=>["prequalifying","qualifying"].includes(row?.type));
  const activeSession=(weekend?.sessions||[]).find((row)=>String(row?.id)===String(weekend?.active_session_id||""))
    ||qualifyingSessions.find((row)=>row?.status!=="completed")
    ||null;
  const dnqRows=classification.filter((row)=>["DNQ","DNPQ"].includes(String(row?.status||"")));
  const raceStrategy=weekend?.race_strategy||null;
  const liveRace=weekend?.live_race||null;
  const canonicalRaceView=usesCanonicalRaceRuntime?raceWeekendCanonicalView(gs):null;
  const raceViewModel=canonicalRaceView||liveRace;
  const canFinalizeLiveRace=raceWeekendCanFinalizeLiveRace(weekend);
  const hasActivePitStop=Object.values(raceViewModel?.pit_states||{}).some((state)=>state?.active);
  const canonicalRedFlagLifecycle=usesCanonicalRaceRuntime
    ?raceViewModel?.race_control_state?.redFlagLifecycle||null
    :null;
  const canonicalRestartMonitor=canonicalRedFlagLifecycle?.restart_monitor||null;
  const canonicalRestartGridRows=collectionRows(canonicalRedFlagLifecycle?.restart_grid)
    .slice()
    .sort((a,b)=>Number(a?.restart_position??999)-Number(b?.restart_position??999));
  const redFlagLifecycle=usesCanonicalRaceRuntime?null:liveRace?.red_flag_lifecycle||null;
  const restartMonitor=redFlagLifecycle?.restart_monitor||null;
  const restartGridRows=collectionRows(redFlagLifecycle?.restart_grid)
    .slice()
    .sort((a,b)=>Number(a?.restart_position??999)-Number(b?.restart_position??999));
  const liveRows=collectionRows(raceViewModel?.classification);
  const playbackSectorMs=raceReferenceSectorMs(liveRows,raceViewModel?.current_sector,{
    fallbackLapMs:raceStrategy?.track_snapshot?.reference_lap_ms||90000,
  });
  const trackState=raceViewModel?.track_state||null;
  const timingSummary=raceViewModel?.timing_summary||null;
  const allRaceEvents=useMemo(()=>collectionRows(raceViewModel?.events).slice().reverse().map((event)=>{
    if(usesCanonicalRaceRuntime){
      const presented=presentCanonicalRaceEvent(event,{
        drivers,
        tyres:gs?.tyres||gs?.dbTyres||[],
      });
      return {
        ...event,
        display_text:presented.text,
        display_label:presented.label,
        display_icon_key:presented.iconKey,
        display_priority:presented.priority,
      };
    }
    return {
      ...event,
      display_text:liveEventText(event,drivers,gs?.tyres||gs?.dbTyres||[]),
    };
  }),[raceViewModel?.events,usesCanonicalRaceRuntime,drivers,gs?.tyres,gs?.dbTyres]);
  const raceViewEvents=useMemo(()=>allRaceEvents.slice(0,40),[allRaceEvents]);
  const raceFeedGroups=useMemo(()=>{
    const byLap=new Map();
    for(const event of allRaceEvents){
      const lap=Math.max(0,Number(event?.lap)||0);
      if(!byLap.has(lap))byLap.set(lap,[]);
      byLap.get(lap).push(event);
    }
    return [...byLap.entries()]
      .sort((a,b)=>b[0]-a[0])
      .map(([lap,events])=>{
        const clusters=[];
        for(const event of events){
          const sector=Math.max(0,Number(event?.sector)||0);
          const key=[
            sector,
            String(event?.display_icon_key||event?.type||"event"),
            String(event?.display_label||raceEventLabel(event)),
          ].join("|");
          const previous=clusters.at(-1);
          if(previous?.key===key){
            previous.events.push(event);
          }else{
            clusters.push({key,sector,events:[event]});
          }
        }
        return {lap,events,clusters};
      });
  },[allRaceEvents]);
  const liveBestSectors=useMemo(()=>{
    const values=(key)=>liveRows.map((row)=>Number(row?.[key])).filter((value)=>Number.isFinite(value)&&value>0);
    const s1=values("sector_1_ms"),s2=values("sector_2_ms"),s3=values("sector_3_ms");
    return {
      sector_1_ms:s1.length?Math.min(...s1):null,
      sector_2_ms:s2.length?Math.min(...s2):null,
      sector_3_ms:s3.length?Math.min(...s3):null,
    };
  },[liveRows]);
  const raceControlPlan=raceStrategy?.race_control_plan||null;
  const raceControlRules=raceControlPlan?.rules||null;
  const weekendWeather=weekend?.weekend_weather||null;
  const weatherObserved=new Set(weekendWeather?.observed_sessions||[]);
  const weatherSessionRows=collectionRows(weekend?.sessions).filter((session)=>weekendWeather?.sessions?.[String(session?.id||"")]);
  const activeWeather=weekendWeather?.sessions?.[String(weekend?.active_session_id||"")]||null;
  const raceWeatherRow=Object.values(weekendWeather?.sessions||{}).find((row)=>row?.kind==="race")||null;
  const completedQualifyingSessions=qualifyingSessions.filter((session)=>session.status==="completed");
  const lastCompletedQualifyingSession=completedQualifyingSessions.at(-1)||null;
  const confirmedEntrants=collectionRows(weekend?.entrants).filter((row)=>row?.status==="confirmed"&&row?.driver_id);
  const selectedEventDriverId=String(selectedRaceEvent?.driver_id??"");
  const selectedEventDriver=selectedEventDriverId?driverObject(drivers,selectedEventDriverId):null;
  const selectedEventTeamId=selectedEventDriverId?String(
    selectedRaceEvent?.team_id
      ??liveRows.find((row)=>String(row?.driver_id??"")===selectedEventDriverId)?.team_id
      ??confirmedEntrants.find((row)=>String(row?.driver_id??"")===selectedEventDriverId)?.team_id
      ??""
  ):"";
  const selectedEventPayload=selectedRaceEvent?.payload&&typeof selectedRaceEvent.payload==="object"
    ?selectedRaceEvent.payload
    :{};
  const qualifyingCutoff=Number(weekend?.qualifying_rule_snapshot?.max_starters??weekend?.qualifying?.cutoff_position);
  const activeControlNotice=usesCanonicalRaceRuntime
    ?canonicalRaceFlagNotice(raceViewModel)
    :controlNotice(raceControlPlan,raceViewModel,drivers);
  const liveTeamForecast=teamRaceForecast(gs,{
    currentLap:raceViewModel?.current_lap||0,
    currentWeather:raceViewModel?.last_weather||null,
    totalLaps:raceViewModel?.total_laps||raceStrategy?.track_snapshot?.laps,
  });
  const lastObservedWeather=lastCompletedQualifyingSession
    ?weekendWeather?.sessions?.[String(lastCompletedQualifyingSession.id)]
    :null;
  const strategyTeamForecast=teamRaceForecast(gs,{
    currentLap:0,
    currentWeather:null,
    totalLaps:raceStrategy?.track_snapshot?.laps,
  });
  const strategyRaceForecast=raceForecastForTeam(gs,playerTeamId);
  const activeQualifyingForecast=weekendWeather?.forecast?.[String(activeSession?.id||"")]||null;
  const activeQualifyingWeather=weekendWeather?.sessions?.[String(activeSession?.id||"")]||null;
  const practiceTrackInputs=weekend?.practice?.track_profile?.inputs||{};
  const openRaceEvent=(event,{auto=false}={})=>{
    if(!event)return;
    if(racePlaying){
      if(usesCanonicalRaceRuntime)invalidateCanonicalPlaybackAdvance();
      setRacePlaying(false);
      setRaceAutoPaused(true);
    }else if(!auto){
      setRaceAutoPaused(false);
    }
    setSelectedRaceEvent(event);
  };
  useEffect(()=>{
    setActiveWindow(raceWindowForWeekend(weekend));
  },[weekend?.phase,weekend?.active_session_id,raceViewModel?.status,Boolean(raceViewModel)]);
  useEffect(()=>{
    if(!raceViewModel){
      setSelectedLiveDriverId("");
      return;
    }
    setSelectedLiveDriverId((current)=>{
      if(current&&liveRows.some((row)=>String(row?.driver_id??"")===String(current)))return current;
      return playerDriverIds.find((id)=>
        liveRows.some((row)=>String(row?.driver_id??"")===String(id))
      )||"";
    });
  },[Boolean(raceViewModel),liveRows.length,playerDriverIds.join("|")]);
  useEffect(()=>{
    if(
      usesCanonicalRaceRuntime||
      !liveRace||
      weekend?.phase!=="race"||
      !racePlaying||
      !hasActivePitStop||
      String(liveRace?.status||"")!=="running"
    )return undefined;
    const tickMs=250;
    const timer=window.setInterval(()=>{
      advanceLivePitClock(Math.max(1,Math.round(tickMs*racePlaybackSpeed)));
    },tickMs);
    return ()=>window.clearInterval(timer);
  },[
    racePlaying,
    racePlaybackSpeed,
    weekend?.phase,
    liveRace?.status,
    hasActivePitStop,
    advanceLivePitClock,
    usesCanonicalRaceRuntime,
  ]);

  useEffect(()=>{
    const frameClock=canonicalRaceFrameClockRef.current;
    if(!usesCanonicalRaceRuntime||weekend?.phase!=="race"||!racePlaying||busy){
      frameClock.reset();
      return undefined;
    }

    let cancelled=false;
    let animationFrameId=null;
    let advancing=false;
    let queuedElapsedMs=0;

    const flushElapsed=async()=>{
      if(cancelled||advancing||queuedElapsedMs<=0)return;
      const elapsedMs=queuedElapsedMs;
      queuedElapsedMs=0;
      advancing=true;
      try{
        const view=await advanceCanonicalRaceElapsed(elapsedMs);
        if(!cancelled&&String(view?.status||"").toLowerCase()==="finished"){
          setRacePlaying(false);
        }
      }catch(error){
        console.error("[RaceWeekend] canonical Race View frame failed:",error);
        if(!cancelled)setRacePlaying(false);
      }finally{
        advancing=false;
      }
    };

    const onFrame=(timestampMs)=>{
      if(cancelled)return;
      const elapsedMs=frameClock.sampleElapsedMs(timestampMs);
      if(elapsedMs>0){
        queuedElapsedMs+=canonicalRaceViewElapsedMs(elapsedMs,racePlaybackSpeed);
        void flushElapsed();
      }
      animationFrameId=window.requestAnimationFrame(onFrame);
    };

    animationFrameId=window.requestAnimationFrame(onFrame);
    return ()=>{
      cancelled=true;
      if(animationFrameId!=null)window.cancelAnimationFrame(animationFrameId);
      frameClock.reset();
    };
  },[
    usesCanonicalRaceRuntime,
    weekend?.phase,
    racePlaying,
    racePlaybackSpeed,
    busy,
    advanceCanonicalRaceElapsed,
  ]);

  useEffect(()=>{
    // A new authoritative sector target starts a fresh visual/playback clock.
    racePlaybackRemainingRatioRef.current=1;
    racePlaybackTimerStateRef.current=null;
  },[liveRace?.current_lap,liveRace?.current_sector]);

  useEffect(()=>{
    if(usesCanonicalRaceRuntime)return undefined;
    if(!liveRace||weekend?.phase!=="race"||!racePlaybackCanRun(liveRace)){
      if(racePlaying)setRacePlaying(false);
      return undefined;
    }
    if(!racePlaying||busy)return undefined;

    const fullDelay=racePlaybackDelayMs(racePlaybackSpeed,playbackSectorMs);
    const ratioAtStart=Math.max(0,Math.min(1,Number(racePlaybackRemainingRatioRef.current)||0));
    const remainingDelay=racePlaybackDelayForRemainingRatio(
      racePlaybackSpeed,
      playbackSectorMs,
      ratioAtStart
    );
    const timerState={
      startedAt:performance.now(),
      fullDelay,
      ratioAtStart,
      fired:false,
    };
    racePlaybackTimerStateRef.current=timerState;

    const timer=window.setTimeout(()=>{
      timerState.fired=true;
      racePlaybackRemainingRatioRef.current=1;
      if(racePlaybackTimerStateRef.current===timerState)racePlaybackTimerStateRef.current=null;
      perform(()=>advanceLiveRaceSector(1));
    },remainingDelay);

    return ()=>{
      window.clearTimeout(timer);
      if(!timerState.fired){
        const elapsed=Math.max(0,performance.now()-timerState.startedAt);
        racePlaybackRemainingRatioRef.current=racePlaybackRemainingRatioAfterElapsed(
          timerState.ratioAtStart,
          elapsed,
          timerState.fullDelay
        );
      }
      if(racePlaybackTimerStateRef.current===timerState)racePlaybackTimerStateRef.current=null;
    };
  },[
    racePlaying,
    racePlaybackSpeed,
    busy,
    weekend?.phase,
    liveRace?.status,
    liveRace?.current_lap,
    liveRace?.current_sector,
    liveRace?.total_laps,
    playbackSectorMs,
    usesCanonicalRaceRuntime,
  ]);
  useEffect(()=>{
    if(usesCanonicalRaceRuntime||!liveRace)return;
    const currentLap=Number(liveRace?.current_lap)||0;
    const important=batchRaceEvents(liveRace?.events||[],playerTeamId,currentLap,playerDriverIds);
    if(!important)return;
    const key=String(important?.event_key||[important?.type,important?.lap,important?.sector,important?.driver_id,important?.message].join(":"));
    if(!key||lastAutoPopupKey.current===key)return;
    lastAutoPopupKey.current=key;
    // High-speed playback should stay visually continuous. Important events
    // remain in the Race Feed and can still be opened manually.
    if(Number(racePlaybackSpeed)>=8)return;
    openRaceEvent(important,{auto:true});
  },[usesCanonicalRaceRuntime,liveRace?.events?.length,liveRace?.current_lap,liveRace?.current_sector,playerTeamId,playerDriverIds.join("|"),racePlaybackSpeed]);

  useEffect(()=>{
    if(!usesCanonicalRaceRuntime){
      lastCanonicalPopupSequence.current=null;
      return;
    }
    const sequenced=allRaceEvents
      .filter((event)=>Number.isFinite(Number(event?.sequence)))
      .sort((a,b)=>Number(a.sequence)-Number(b.sequence));
    const maximum=sequenced.length?Number(sequenced.at(-1).sequence):0;
    const previous=lastCanonicalPopupSequence.current;
    if(previous==null||maximum<previous){
      lastCanonicalPopupSequence.current=maximum;
      return;
    }
    if(maximum===previous)return;

    const fresh=sequenced.filter((event)=>Number(event.sequence)>previous);
    lastCanonicalPopupSequence.current=maximum;
    const important=batchCanonicalRaceAttentionEvents(fresh,{playerDriverIds});
    if(!important)return;
    const key=String(important?.event_key||important?.id||important?.key||important?.sequence||"");
    if(!key||lastAutoPopupKey.current===key)return;
    lastAutoPopupKey.current=key;
    // At x8/x16 an automatic modal pause makes the camera appear to teleport.
    // Keep the event canonical but surface it through Race Feed instead.
    if(Number(racePlaybackSpeed)>=8)return;
    openRaceEvent(important,{auto:true});
  },[usesCanonicalRaceRuntime,allRaceEvents.length,playerDriverIds.join("|"),racePlaybackSpeed]);

  useEffect(()=>{
    const shortcutActive=()=>(
      activeWindow==="live"&&
      weekend?.phase==="race"&&
      String(raceViewModel?.status||"")==="running"&&
      !selectedRaceEvent
    );
    const editableTarget=(target)=>{
      const tag=String(target?.tagName||"").toUpperCase();
      return Boolean(target?.isContentEditable||["INPUT","TEXTAREA","SELECT"].includes(tag));
    };
    const onKeyDown=(event)=>{
      if(event.code!=="Space"||event.repeat||!shortcutActive()||editableTarget(event.target))return;
      // Capture before a focused Track/Speed/etc button can consume Space as
      // another click. In Race View, Space is the dedicated Play/Pause key.
      event.preventDefault();
      event.stopPropagation();
      toggleRacePlayback();
    };
    const onKeyUp=(event)=>{
      if(event.code!=="Space"||!shortcutActive()||editableTarget(event.target))return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown",onKeyDown,true);
    window.addEventListener("keyup",onKeyUp,true);
    return ()=>{
      window.removeEventListener("keydown",onKeyDown,true);
      window.removeEventListener("keyup",onKeyUp,true);
    };
  },[
    activeWindow,
    weekend?.phase,
    raceViewModel?.status,
    raceViewModel?.current_lap,
    raceViewModel?.current_sector,
    racePlaying,
    busy,
    selectedRaceEvent,
  ]);

  const lastResult=useMemo(()=>{
    const key=weekend?.race_result_key;
    if(!key)return null;
    return (gs?.results||[]).find((row)=>row?.key===key)||null;
  },[gs?.results,weekend?.race_result_key]);

  const driverStandings=gs?.standings?.drivers||[];
  const constructorStandings=gs?.standings?.teams||gs?.standings?.constructors||[];
  const driverStandingById=new Map(driverStandings.map((row,index)=>[
    String(row?.driver_id??row?.id??""),
    {position:Number(row?.position??index+1),points:Number(row?.points??0)},
  ]));
  const constructorStandingById=new Map(constructorStandings.map((row,index)=>[
    String(row?.team_id??row?.constructor_id??row?.id??""),
    {position:Number(row?.position??index+1),points:Number(row?.points??0)},
  ]));
  const entrantIds=new Set(confirmedEntrants.map((row)=>String(row.driver_id)));
  const strategyFormLeaders=confirmedEntrants.map((entry)=>({
    driver_id:String(entry.driver_id),
    form:driverFormSnapshot(gs,entry.driver_id),
  })).filter((row)=>Number.isFinite(Number(row.form?.score)))
    .sort((a,b)=>Number(b.form.score)-Number(a.form.score))
    .slice(0,3);
  const qualifyingOverperformers=classification.map((row)=>{
    const form=driverFormSnapshot(gs,row.driver_id);
    const expected=Number(form?.entries?.[0]?.expected_finish);
    const position=Number(row?.position);
    return {
      driver_id:String(row.driver_id),
      position,
      expected,
      delta:Number.isFinite(expected)&&Number.isFinite(position)?expected-position:null,
    };
  }).filter((row)=>Number.isFinite(row.delta)&&row.delta>0.4)
    .sort((a,b)=>b.delta-a.delta)
    .slice(0,3);
  const gpWinnerCounts=new Map();
  for(const result of gs?.results||[]){
    const sameGp=String(result?.gp_id||"")===String(weekend?.gp_id||"")
      ||String(result?.name||result?.gp_name||"").toLowerCase()===String(weekend?.gp_name||"").toLowerCase();
    if(!sameGp)continue;
    const winner=(result?.classification||[]).find((row)=>Number(row?.position)===1)||(result?.classification||[])[0];
    const did=String(winner?.driver_id||"");
    if(did&&entrantIds.has(did))gpWinnerCounts.set(did,(gpWinnerCounts.get(did)||0)+1);
  }
  const previousGpWinners=[...gpWinnerCounts.entries()]
    .map(([driver_id,wins])=>({driver_id,wins}))
    .sort((a,b)=>b.wins-a.wins)
    .slice(0,3);
  const strategyForecastWindows=forecastRaceWindows(strategyRaceForecast,raceStrategy?.track_snapshot?.laps);

  const terminalWeekend=["results","completed"].includes(String(weekend?.phase));
  const windowTabs=[
    {id:"overview",label:"Forecast",enabled:true},
    {id:"practice",label:"Practice",enabled:!terminalWeekend&&(Boolean(weekend?.practice)||["practice","practice_complete"].includes(String(weekend?.phase)))},
    {id:"qualifying",label:"Qualifying",enabled:!terminalWeekend&&qualifyingSessions.length>0},
    {id:"strategy",label:"Strategy",enabled:["grid_ready","race"].includes(String(weekend?.phase))&&Boolean(raceStrategy)},
    {id:"grid",label:"Starting Grid",enabled:["grid_ready","race"].includes(String(weekend?.phase))&&startingGridRows.length>0},
    {id:"live",label:"Live Timing",enabled:String(weekend?.phase)==="race"},
    {id:"detailed_timing",label:"Detailed Timing",enabled:String(weekend?.phase)==="race"&&Boolean(raceViewModel)},
    {id:"race_feed",label:"Race Feed",enabled:String(weekend?.phase)==="race"&&Boolean(raceViewModel)},
    {id:"classification",label:"Results",enabled:Boolean(lastResult)||terminalWeekend},
  ];

  if(!weekend){
    return <div className="min-h-[calc(100vh-2.5rem)] bg-[#080b11] p-6 text-slate-100">
      <div className="rounded-xl border border-white/10 bg-[#11161f] p-5">
        <h2 className="text-lg font-semibold">Race Weekend</h2>
        <p className="text-sm text-slate-400 mt-1">No active race weekend. Advance the calendar to the next Grand Prix weekend.</p>
      </div>
    </div>;
  }

  const perform=async(fn)=>{
    if(busy)return null;
    setBusy(true);
    try{
      return await fn();
    }catch(error){
      console.error("[RaceWeekend] action failed:",error);
      pushToast?.({
        title:"Race Weekend action failed",
        description:"The previous race state was kept. You can retry the action.",
        type:"error",
        ttl:4200,
      });
      return null;
    }finally{
      setBusy(false);
    }
  };

  const advanceSession=()=>perform(async()=>{
    const res=await advance();
    if(res?.breakReason!=="race_weekend"&&gs?.raceWeekendState?.phase==="results")navigate("/Home");
  });
  const continueRaceWeekend=()=>perform(async()=>{
    await continueWeekend();
  });
  const finalizeLiveRace=()=>perform(async()=>{
    const nextWeekend=await runRace();
    if(String(nextWeekend?.phase||"")==="results")setActiveWindow("classification");
  });
  const simulateCanonicalRaceToFinish=async()=>{
    const resumeOnFailure=racePlaying;
    invalidateCanonicalPlaybackAdvance();
    setRacePlaying(false);
    const result=await perform(async()=>{
      // Give React one paint/frame to tear down the live frame loop before the
      // atomic fast scheduler claims the canonical RaceState.
      await new Promise((resolve)=>window.requestAnimationFrame(()=>resolve()));
      const view=await autosimCanonicalRace();
      if(!view)throw new Error("Canonical Autosim did not return a finished race view");
      return view;
    });
    if(!result&&resumeOnFailure)setRacePlaying(true);
    return result;
  };
  const toggleRacePlayback=()=>{
    if(busy||String(raceViewModel?.status||"")!=="running")return;
    if(racePlaying){
      if(usesCanonicalRaceRuntime)invalidateCanonicalPlaybackAdvance();
      setRacePlaying(false);
      return;
    }
    const firstActivation=!racePlaybackActivatedRef.current;
    racePlaybackActivatedRef.current=true;
    setRaceAutoPaused(false);
    setRacePlaying(true);
    // A freshly mounted Race View has no recoverable presentation-only
    // fractional sector. Advance immediately so Play always produces motion.
    // Normal Pause/Resume in the same view preserves the remaining clock.
    if(
      !usesCanonicalRaceRuntime&&(
        firstActivation||
        (Number(liveRace?.current_lap||0)<=0&&Number(liveRace?.current_sector||0)<=0)
      )
    ){
      racePlaybackRemainingRatioRef.current=1;
      perform(()=>advanceLiveRaceSector(1));
    }
  };
  const changeRacePlaybackSpeed=(speed)=>{
    if(
      usesCanonicalRaceRuntime&&
      racePlaying&&
      Number(speed)!==Number(racePlaybackSpeed)
    ){
      invalidateCanonicalPlaybackAdvance();
    }
    setRacePlaybackSpeed(speed);
  };

  return <div className="min-h-[calc(100vh-2.5rem)] bg-[#080b11] p-2 md:p-3 text-slate-100 grid gap-2 content-start">
    {!((activeWindow==="live"||activeWindow==="detailed_timing"||activeWindow==="race_feed")&&weekend.phase==="race")&&<div className="rounded-lg border border-white/10 bg-[#11161f] p-2 shadow-lg">
      <div className="grid grid-cols-5 gap-1">
        {STEPS.map(([id,label],index)=>{
          const state=index<currentIndex?"complete":index===currentIndex?"active":"upcoming";
          const cls=state==="complete"
            ?"bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
            :state==="active"
              ?"bg-slate-100 border-slate-100 text-slate-950"
              :"bg-white/[0.03] border-white/10 text-slate-500";
          return <div key={id} className={`border rounded-lg px-2 py-1.5 text-center text-xs md:text-sm font-medium ${cls}`}>
            {label}
          </div>;
        })}
      </div>
    </div>}

    <nav className="sticky top-10 z-40 -mx-2 md:-mx-3 px-2 md:px-3 border-y border-white/10 bg-[#080b11]/95 backdrop-blur">
      <div className="flex items-center justify-between gap-2 py-1">
        <div className="flex min-w-0 gap-1 overflow-x-auto">
          {windowTabs.map((tab)=>(
            <button
              type="button"
              key={tab.id}
              disabled={!tab.enabled}
              onClick={()=>tab.enabled&&setActiveWindow(tab.id)}
              className={
                "shrink-0 rounded-md px-3 py-1.5 text-[11px] font-semibold transition "+
                (activeWindow===tab.id
                  ?"bg-slate-100 text-slate-950"
                  :tab.enabled
                    ?"border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08]"
                    :"border border-white/5 bg-white/[0.02] text-slate-700 cursor-not-allowed")
              }
            >
              {tab.label}
            </button>
          ))}
        </div>
        {weekend.phase==="race"&&raceViewModel?.status==="running"?<div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={toggleRacePlayback}
            title={racePlaying?"Pause live race":"Play live race"}
            className={"inline-flex h-7 w-8 items-center justify-center rounded-md border text-[11px] font-bold transition disabled:opacity-40 "+(racePlaying?"border-sky-300/40 bg-sky-400/15 text-sky-200":"border-white/15 bg-white/[0.05] text-slate-200 hover:bg-white/10")}
          >
            {racePlaying?<Pause className="h-3.5 w-3.5 fill-current"/>:<Play className="h-3.5 w-3.5 fill-current"/>}
          </button>
          <div className="flex items-center rounded-md border border-white/10 bg-black/20 p-0.5">
            {playbackSpeeds.map((speed)=><button
              type="button"
              key={speed}
              onClick={()=>changeRacePlaybackSpeed(speed)}
              title={speed+"× playback speed"}
              className={"rounded px-1.5 py-1 text-[9px] font-bold transition "+(racePlaybackSpeed===speed?"bg-slate-100 text-slate-950":"text-slate-500 hover:bg-white/[0.08] hover:text-slate-200")}
            >{speed}×</button>)}
          </div>
          {racePlaying?<span className="hidden items-center gap-1 rounded bg-emerald-500/[0.08] px-1.5 py-1 text-[8px] font-bold uppercase tracking-[0.12em] text-emerald-300 lg:inline-flex"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300"/>Live Motion</span>:null}
          {!racePlaying&&raceAutoPaused?<span className="hidden items-center gap-1 rounded border border-amber-400/20 bg-amber-500/[0.08] px-1.5 py-1 text-[8px] font-bold uppercase tracking-[0.12em] text-amber-300 lg:inline-flex"><Pause className="h-3 w-3"/>Auto-paused</span>:null}
          {!usesCanonicalRaceRuntime?<>

          <div className="mx-0.5 h-5 w-px bg-white/10"/>
          <button disabled={busy} className="rounded-md border border-sky-400/20 bg-sky-400/[0.06] px-2 py-1.5 text-[9px] font-semibold text-sky-200 hover:bg-sky-400/[0.12] disabled:opacity-50" onClick={()=>{setRacePlaying(false);perform(()=>advanceLiveRaceSector(1));}}>Step</button>
          <button disabled={busy} className="rounded-md border border-white/12 bg-white/[0.04] px-2 py-1.5 text-[9px] font-semibold hover:bg-white/[0.08] disabled:opacity-50" onClick={()=>{setRacePlaying(false);perform(()=>advanceLiveRace(1));}}>+1 Lap</button>
          <button disabled={busy} className="rounded-md bg-slate-100 px-2 py-1.5 text-[9px] font-semibold text-slate-950 hover:bg-white disabled:opacity-50" onClick={()=>{setRacePlaying(false);perform(()=>advanceLiveRace(Number(liveRace.total_laps)||1));}}>Finish</button>
          </>:<>
            <span className="rounded border border-cyan-400/20 bg-cyan-400/[0.06] px-2 py-1 text-[8px] font-bold uppercase tracking-[0.12em] text-cyan-200">RW2 continuous</span>
            <button
              type="button"
              disabled={busy}
              onClick={simulateCanonicalRaceToFinish}
              className="rounded-md bg-slate-100 px-2.5 py-1.5 text-[9px] font-bold text-slate-950 hover:bg-white disabled:opacity-50"
              title="Run the same canonical race simulation to the finish without animation"
            >
              {busy?"Simulating…":"Simulate to finish"}
            </button>
          </>}
        </div>:canFinalizeLiveRace?<div className="flex shrink-0 items-center gap-2">
          <span className="hidden rounded border border-emerald-400/20 bg-emerald-500/[0.08] px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-emerald-300 md:inline-flex">Race finished</span>
          <button
            type="button"
            disabled={busy}
            onClick={finalizeLiveRace}
            className="rounded-md bg-slate-100 px-3 py-1.5 text-[10px] font-bold text-slate-950 hover:bg-white disabled:opacity-50"
          >
            {busy?"Finalising…":"View Results"}
          </button>
        </div>:null}
      </div>
    </nav>

    <OverviewPanel {...{activeWindow,weatherObserved,weatherSessionRows,weekend,weekendWeather}}/>
    <PracticeLivePanel {...{activeWindow,busy,drivers,gs,perform,playerEntrants,practiceActiveDrivers,practiceClockOffsetSec,practiceClockRunning,practiceClockSpeed,practiceHistoryExpanded,repairManagedCar,runPractice,setPracticeActiveDrivers,setPracticeClockRunning,setPracticeClockSpeed,setPracticeHistoryExpanded,setPracticeProgramme,teams,weekend}}/>
    <PracticeSummaryPanel {...{activeSession,activeWindow,busy,continueRaceWeekend,drivers,gs,playerPracticeResults,weekend}}/>
    <QualifyingPanels {...{activeQualifyingForecast,activeQualifyingWeather,activeSession,activeWindow,busy,classification,completedQualifyingSessions,confirmedEntrants,continueRaceWeekend,drivers,gs,lastCompletedQualifyingSession,perform,playerEntrants,playerTeamId,practiceTrackInputs,qualifyingCutoff,qualifyingSessions,runQualifying,teams,weekend}}/>
    {(weekend.phase==="grid_ready"||weekend.phase==="race")&&(
      <div className="grid gap-4">
        <QualifyingRecapPanel {...{activeWindow,classification,confirmedEntrants,drivers,playerTeamId,qualifyingCutoff,startingGridRows,teams}}/>

        <RaceStrategyPanel {...{activeWindow,classification,constructorStandingById,driverStandingById,drivers,gs,lastObservedWeather,playerEntrants,playerTeamId,practiceTrackInputs,previousGpWinners,qualifyingOverperformers,raceStrategy,setRaceStrategy,strategyForecastWindows,strategyFormLeaders,strategyRaceForecast,strategyTeamForecast,teams}}/>


        <RaceLivePanel {...{activeControlNotice,activeWindow,busy,cancelLiveCommand,canonicalRaceView,canonicalRedFlagLifecycle,canonicalRestartGridRows,canonicalRestartMonitor,drivers,fastForwardLiveRaceRestart,finalizeLiveRace,gs,liveRace,liveRows,liveTeamForecast,openRaceEvent,perform,playbackSectorMs,playerEntrants,playerTeamId,practiceTrackInputs,racePlaybackSpeed,racePlaying,raceStrategy,raceViewEvents,raceViewModel,redFlagLifecycle,repairRedFlagDamage,restartGridRows,restartLiveRace,restartMonitor,selectedLiveDriverId,selectedPlayerEntry,setLiveCommand,setRedFlagStrategy,setRedFlagTyre,setSelectedLiveDriverId,teams,timingSummary,trackState,usesCanonicalRaceRuntime,weekend}}/>
        <RaceFeedPanel {...{activeWindow,allRaceEvents,drivers,gs,liveRows,openRaceEvent,raceFeedGroups,raceViewModel,teams,weekend}}/>
        <RaceTimingPanel {...{activeWindow,drivers,gs,liveBestSectors,liveRows,liveTimingMode,playerTeamId,raceViewModel,selectedLiveDriverId,setLiveTimingMode,setSelectedLiveDriverId,teams,weekend}}/>
        <RaceGridPanel {...{activeWindow,busy,continueRaceWeekend,dnqRows,driverStandingById,drivers,gs,perform,playerTeamId,raceStrategy,raceViewModel,startLiveRace,startingGridRows,teams,weekend}}/>
      </div>
    )}

    <ClassificationPanel {...{activeWindow,advanceSession,busy,constructorStandingById,constructorStandings,driverStandingById,driverStandings,drivers,gs,lastResult,navigate,playerTeamId,raceStrategy,startingGridRows,teams,weekend}}/>
    <RaceEventModal {...{drivers,gs,liveRows,raceAutoPaused,selectedEventDriver,selectedEventDriverId,selectedEventPayload,selectedEventTeamId,selectedRaceEvent,setRaceAutoPaused,setSelectedRaceEvent,teams}}/>

  </div>;
}
