import {
  RACE_WEEKEND_ENGINES,
  normalizeRaceWeekendEngineVersion,
} from "../race2/contracts/raceContracts.js";

export function liveRaceIsInProgress(liveRace) {
  if (!liveRace || typeof liveRace !== "object") return false;
  const status = String(liveRace.status || "running").toLowerCase();
  return !["finished", "completed"].includes(status);
}

function canonicalRaceState(weekend){
  if(!weekend||typeof weekend!=="object")return null;
  const engine=normalizeRaceWeekendEngineVersion(weekend.engine_version,{
    fallback:RACE_WEEKEND_ENGINES.LEGACY,
  });
  if(engine!==RACE_WEEKEND_ENGINES.RW2)return null;
  return weekend?.canonical_race_runtime?.state||null;
}

/**
 * The Legacy race engine is retired. A weekend saved on it (engine_version
 * "legacy" or missing) moves to RW2 when the save is loaded. Its sessions,
 * qualifying and starting grid stay; a Legacy live race that was in progress
 * is dropped, so that race restarts from its starting grid on RW2. Results
 * that were already archived are restored as before.
 */
export function retireLegacyRaceWeekend(weekend){
  if(!weekend||typeof weekend!=="object")return weekend??null;
  const engine=normalizeRaceWeekendEngineVersion(weekend.engine_version,{
    fallback:RACE_WEEKEND_ENGINES.LEGACY,
  });
  if(engine===RACE_WEEKEND_ENGINES.RW2)return weekend;
  const {live_race:liveRace,...rest}=weekend;
  return {
    ...rest,
    // A race that was running stays on the race; it restarts from the grid.
    ...(liveRaceIsInProgress(liveRace)?{phase:"race",active_session_id:"race"}:{}),
    engine_version:RACE_WEEKEND_ENGINES.RW2,
    legacy_engine_retired:{
      from_engine:String(weekend.engine_version||RACE_WEEKEND_ENGINES.LEGACY),
      phase:String(weekend.phase||"")||null,
      live_race_discarded:Boolean(liveRace),
    },
  };
}

export function raceWeekendCanFinalizeLiveRace(weekend) {
  if (!weekend || String(weekend.phase || "") !== "race") return false;
  const canonical=canonicalRaceState(weekend);
  if(canonical)return String(canonical.status||"").toLowerCase()==="finished";

  const liveRace = weekend.live_race;
  if (!liveRace || String(liveRace.status || "").toLowerCase() !== "finished") return false;
  const totalLaps = Math.max(1, Number(liveRace.total_laps) || 1);
  return (
    Number(liveRace.current_lap) >= totalLaps &&
    Number(liveRace.current_sector ?? 3) >= 3
  );
}

export function normalizeRaceWeekendResumeState(weekend) {
  if (!weekend || typeof weekend !== "object") return weekend ?? null;
  const canonical=canonicalRaceState(weekend);
  const canonicalActive=Boolean(
    canonical&&
    !["finished","completed"].includes(String(canonical.status||"").toLowerCase())
  );
  if (!canonicalActive && !liveRaceIsInProgress(weekend.live_race)) return weekend;
  if (
    String(weekend.phase || "") === "race" &&
    String(weekend.active_session_id || "") === "race"
  ) return weekend;
  return {
    ...weekend,
    phase: "race",
    active_session_id: "race",
  };
}

export function raceWindowForWeekend(weekend) {
  const phase = String(weekend?.phase || "");
  const liveRace = weekend?.live_race || null;
  const canonical=canonicalRaceState(weekend);

  // A running canonical or Legacy race is authoritative after save/load or
  // browser refresh. Stale Practice/Qualifying metadata must never pull the
  // player backwards once the race has started.
  if(canonical&&phase==="race")return "live";
  if (liveRaceIsInProgress(liveRace)) return "live";

  if (phase === "practice" || phase === "practice_complete") return "practice";
  if (phase === "qualifying" || phase === "qualifying_wait") return "qualifying";
  if (phase === "grid_ready") return "strategy";
  if (phase === "race") return liveRace ? "live" : "grid";
  if (phase === "results" || phase === "completed") return "classification";
  return "overview";
}
