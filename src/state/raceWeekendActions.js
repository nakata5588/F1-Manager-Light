// src/state/raceWeekendActions.js
// Race Weekend actions of the game store. Each one runs the engine on the
// current state, commits it and writes the weekend checkpoint.
import { nextRacePlaybackEpoch, racePlaybackAdvanceAllowed } from "@/race2/runtime/RacePlaybackGate.js";
import { writeRollingAutosave, checkpointRaceWeekendState } from "./storePersistence.js";
import { clampISO } from "./storeHelpers.js";

/**
 * Race Weekend actions of the game store (practice, qualifying, live race,
 * red flags, autosim), created with the store's set/get.
 */
export function createRaceWeekendActions(set, get) {
  return {
    /** ===================== RACE WEEKEND ACTIONS ===================== */
    setRaceWeekendPracticeProgramme: async (driverId,programmeId) => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.setPracticeProgramme(gs,{driverId,programmeId});
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState||null;
    },

    setRaceWeekendStrategy: async (driverId,patch) => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.setRaceStrategy(gs,{driverId,patch});
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.race_strategy||null;
    },

    runManagedPracticeStint: async (driverId,minutes=10) => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.runManagedPracticeStint(gs,{driverId,minutes});
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.managed_practice||null;
    },

    advanceManagedPracticeMinute: async (driverIds=[]) => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.advanceManagedPracticeMinute(gs,{driverIds:Array.isArray(driverIds)?driverIds:[driverIds]});
      if(next===gs)return gs?.raceWeekendState?.managed_practice||null;
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.managed_practice||null;
    },

    repairManagedPracticeCar: async (driverId,minutes=15) => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.repairManagedPracticeCar(gs,{driverId,minutes});
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.managed_practice||null;
    },

    completeRaceWeekendPractice: async () => {
      const gs=get().gameState;
      const weekend=gs?.raceWeekendState;
      const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.completePracticeSession(gs,{gp});
      set({gameState:next});
      try {
        writeRollingAutosave(next);
      } catch {}
      return next?.raceWeekendState||null;
    },

    completeRaceWeekendQualifying: async () => {
      const gs=get().gameState;
      const weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      const gp=gs?.calendar?.[Number(weekend.roundIndex)||0]||null;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.completeQualifyingSession(gs,{gp});
      set({gameState:next});
      try {
        writeRollingAutosave(next);
      } catch {}
      return next?.raceWeekendState||null;
    },

    startRaceWeekendLiveRace: async () => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      let weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      const gp=gs?.calendar?.[Number(weekend.roundIndex)||0]||null;

      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        const next=runtimeMod.advanceRaceWeekendElapsed(gs,{gp,elapsedMs:0});
        if(next!==gs){
          set({gameState:next});
          checkpointRaceWeekendState(next);
        }
        return runtimeMod.raceWeekendCanonicalView(next);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      const next=mod.startLiveRace(gs,{gp});
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    advanceRaceWeekendLiveRace: async (laps=1) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      let weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        return runtimeMod.raceWeekendCanonicalView(gs);
      }

      const gp=gs?.calendar?.[Number(weekend.roundIndex)||0]||null;
      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      const next=mod.advanceLiveRaceSession(gs,{gp,laps});
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    advanceRaceWeekendLiveRaceSector: async (sectors=1) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      let weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        return runtimeMod.raceWeekendCanonicalView(gs);
      }

      const gp=gs?.calendar?.[Number(weekend.roundIndex)||0]||null;
      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      const next=mod.advanceLiveRaceSectorSession(gs,{gp,sectors});
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    invalidateRaceWeekendPlaybackAdvance: () => {
      set((state)=>({
        raceWeekendPlaybackEpoch:nextRacePlaybackEpoch(state?.raceWeekendPlaybackEpoch),
      }));
    },

    advanceRaceWeekendElapsed: async (elapsedMs=0) => {
      const beforeImport=get().gameState;
      if(!beforeImport?.raceWeekendState)return null;
      const playbackEpoch=get().raceWeekendPlaybackEpoch;

      const mod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");

      // Pause/speed changes invalidate any frame that was already waiting on this
      // async boundary. Without this guard an x16 frame can still commit several
      // metres after the user has pressed Pause.
      if(!racePlaybackAdvanceAllowed(
        playbackEpoch,
        get().raceWeekendPlaybackEpoch,
        {autosimActive:get().raceWeekendAutosimActive}
      )){
        return mod.raceWeekendCanonicalView(get().gameState);
      }

      // The import yields to the event loop. Re-read GameState so overlapping UI
      // ticks cannot advance an RW2 runtime from a stale snapshot.
      const gs=get().gameState;
      const weekend=gs?.raceWeekendState;
      if(!weekend)return null;

      const gp=gs?.calendar?.[Number(weekend.roundIndex)||0]||null;
      const next=mod.advanceRaceWeekendElapsed(gs,{gp,elapsedMs});
      if(!racePlaybackAdvanceAllowed(
        playbackEpoch,
        get().raceWeekendPlaybackEpoch
      )){
        return mod.raceWeekendCanonicalView(get().gameState);
      }
      if(next!==gs){
        set({gameState:next});
        if(mod.raceWeekendCanonicalCheckpointDue(gs,next)){
          checkpointRaceWeekendState(next);
        }
      }
      return mod.raceWeekendCanonicalView(next);
    },

    autosimRaceWeekendRace: async () => {
      if(get().raceWeekendAutosimActive)return null;
      const beforeImport=get().gameState;
      if(!beforeImport?.raceWeekendState)return null;

      // Coordination token: live Race View frames may continue to be scheduled
      // while the fast runner yields, but they are not allowed to mutate the
      // canonical RaceState until Autosim releases ownership.
      set({raceWeekendAutosimActive:true});
      try{
        const mod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");

        const base=get().gameState;
        const weekend=base?.raceWeekendState;
        if(!weekend)return null;
        if(!mod.raceWeekendUsesCanonicalRuntime(base))return null;

        const gp=base?.calendar?.[Number(weekend.roundIndex)||0]||null;
        const batchSteps=250;
        const maxSteps=1_000_000;
        let simulated=base;
        let steps=0;

        while(
          String(simulated?.raceWeekendState?.canonical_race_runtime?.state?.status||"")!=="finished"&&
          steps<maxSteps
        ){
          simulated=mod.autosimRaceWeekendBatch(simulated,{
            gp,
            steps:Math.min(batchSteps,maxSteps-steps),
          });
          steps+=batchSteps;

          if(String(simulated?.raceWeekendState?.canonical_race_runtime?.state?.status||"")==="finished")break;

          // Keep the browser responsive without giving live playback ownership
          // of the RaceState. advanceRaceWeekendElapsed observes the lock above.
          await new Promise((resolve)=>setTimeout(resolve,0));
          if(get().gameState!==base){
            throw new Error("Race Weekend state changed while canonical Autosim was running");
          }
        }

        if(String(simulated?.raceWeekendState?.canonical_race_runtime?.state?.status||"")!=="finished"){
          throw new Error(`RW2 race did not finish within ${maxSteps} canonical steps`);
        }
        if(get().gameState!==base){
          throw new Error("Race Weekend state changed before canonical Autosim could commit");
        }

        set({gameState:simulated});
        checkpointRaceWeekendState(simulated);
        return mod.raceWeekendCanonicalView(simulated);
      }finally{
        set({raceWeekendAutosimActive:false});
      }
    },

    advanceRaceWeekendLivePitClock: async (deltaMs=250) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        return runtimeMod.raceWeekendCanonicalView(gs);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      // Re-read after the dynamic import so a simultaneous sector advance cannot
      // be overwritten by a pit-clock tick that started from an older snapshot.
      gs=get().gameState;
      const next=mod.advanceLivePitClockSession(gs,{deltaMs});
      if(next!==gs)set({gameState:next});
      return next?.raceWeekendState?.live_race||null;
    },

    setRaceWeekendLiveCommand: async (command) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        const weekend=gs?.raceWeekendState;
        const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
        const next=runtimeMod.queueRaceWeekendCanonicalCommand(gs,{gp,command:command||{}});
        if(next!==gs){
          set({gameState:next});
          checkpointRaceWeekendState(next);
        }
        return runtimeMod.raceWeekendCanonicalView(next);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      const next=mod.setLiveRaceCommand(gs,command||{});
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    cancelRaceWeekendLiveCommand: async (command={}) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        const weekend=gs?.raceWeekendState;
        const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
        const next=runtimeMod.cancelRaceWeekendCanonicalCommand(gs,{gp,criteria:command});
        if(next!==gs){
          set({gameState:next});
          checkpointRaceWeekendState(next);
        }
        return runtimeMod.raceWeekendCanonicalView(next);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      const next=mod.cancelLiveRaceOrder(gs,command);
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    setRaceWeekendRedFlagTyre: async (command={}) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        const weekend=gs?.raceWeekendState;
        const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
        const next=runtimeMod.applyRaceWeekendCanonicalRedFlagWork(gs,{
          gp,
          work:{...command,type:"tyre"},
        });
        if(next!==gs){
          set({gameState:next});
          checkpointRaceWeekendState(next);
        }
        return runtimeMod.raceWeekendCanonicalView(next);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      const next=mod.setRedFlagTyreWork(gs,command);
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    repairRaceWeekendRedFlagDamage: async (command={}) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        const weekend=gs?.raceWeekendState;
        const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
        const next=runtimeMod.applyRaceWeekendCanonicalRedFlagWork(gs,{
          gp,
          work:{...command,type:"repair"},
        });
        if(next!==gs){
          set({gameState:next});
          checkpointRaceWeekendState(next);
        }
        return runtimeMod.raceWeekendCanonicalView(next);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      const next=mod.setRedFlagDamageRepair(gs,command);
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    setRaceWeekendRedFlagStrategy: async (command={}) => {
      const runtimeMod=await import("@/race2/gateway/RaceWeekendRuntimeGateway.js");
      let gs=get().gameState;
      if(runtimeMod.raceWeekendUsesCanonicalRuntime(gs)){
        const weekend=gs?.raceWeekendState;
        const gp=gs?.calendar?.[Number(weekend?.roundIndex)||0]||null;
        const next=runtimeMod.applyRaceWeekendCanonicalRedFlagWork(gs,{
          gp,
          work:{...command,type:"strategy"},
        });
        if(next!==gs){
          set({gameState:next});
          checkpointRaceWeekendState(next);
        }
        return runtimeMod.raceWeekendCanonicalView(next);
      }

      const mod=await import("@/engine/RaceWeekendEngine");
      gs=get().gameState;
      const next=mod.setRedFlagRestartStrategy(gs,command);
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
      }
      return next?.raceWeekendState?.live_race||null;
    },

    assessRaceWeekendLiveRaceRestart: async () => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.assessLiveRaceRestartSession(gs);
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.live_race||null;
    },

    fastForwardRaceWeekendLiveRaceRestart: async () => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.fastForwardLiveRaceRestartSession(gs);
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.live_race||null;
    },

    prepareRaceWeekendLiveRaceRestart: async () => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.prepareLiveRaceRestartSession(gs);
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.live_race||null;
    },

    resumeRaceWeekendLiveRace: async () => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.resumeLiveRaceSession(gs);
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.live_race||null;
    },

    restartRaceWeekendLiveRace: async () => {
      const gs=get().gameState;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=mod.restartLiveRaceFromRedFlagSession(gs);
      set({gameState:next});
      checkpointRaceWeekendState(next);
      return next?.raceWeekendState?.live_race||null;
    },

    completeRaceWeekendRace: async () => {
      const gs=get().gameState;
      const weekend=gs?.raceWeekendState;
      if(!weekend)return null;
      const gp=gs?.calendar?.[Number(weekend.roundIndex)||0]||null;
      const mod=await import("@/engine/RaceWeekendEngine");
      const next=await mod.completeRaceSession(gs,{gp});
      set({gameState:next});
      try {
        writeRollingAutosave(next);
      } catch {}
      return next?.raceWeekendState||null;
    },

    continueRaceWeekendSession: async () => {
      const mod=await import("@/engine/RaceWeekendEngine");
      let gs=get().gameState;
      if(!gs?.raceWeekendState)return null;

      let next=mod.continueRaceWeekendSession(gs);
      if(next!==gs){
        set({gameState:next});
        checkpointRaceWeekendState(next);
        return {
          oldDate:clampISO(gs.currentDateISO),
          newDate:clampISO(next.currentDateISO),
          roundChanged:false,
          round:next.currentRound??0,
          breakReason:"race_weekend",
          raceWeekendPhase:next.raceWeekendState?.phase,
          sameDay:true,
        };
      }

      const advanced=await get().advanceOneDayUntilBreak();
      gs=get().gameState;
      next=mod.continueRaceWeekendSession(gs);
      if(next!==gs){
        set({gameState:next});
        return {
          ...(advanced||{}),
          breakReason:"race_weekend",
          raceWeekendPhase:next.raceWeekendState?.phase,
        };
      }
      return advanced;
    },
  };
}
