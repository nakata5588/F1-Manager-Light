// src/pages/raceWeekend/QualifyingPanels.jsx
// Qualifying in progress and the wait before it.
import React from "react";
import { practiceWeekendImpact } from "../../domain/driverPerformance.js";
import { driverName, formatLapTime, signedValue, QualifyingTable } from "./format.jsx";

export default function QualifyingPanels({
  activeQualifyingForecast,
  activeQualifyingWeather,
  activeSession,
  activeWindow,
  busy,
  classification,
  completedQualifyingSessions,
  confirmedEntrants,
  continueRaceWeekend,
  drivers,
  gs,
  lastCompletedQualifyingSession,
  perform,
  playerEntrants,
  playerTeamId,
  practiceTrackInputs,
  qualifyingCutoff,
  qualifyingSessions,
  runQualifying,
  teams,
  weekend,
}){
  return <>
    {activeWindow==="qualifying"&&weekend.phase==="qualifying"&&(
      <div className="rounded-xl border border-white/10 bg-[#11161f] p-5 shadow-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Qualifying session</div>
            <h3 className="mt-1 text-lg font-semibold">{activeSession?.label||"Qualifying"}</h3>
            <p className="text-sm text-slate-400 mt-1">Compact timing view; completed sessions stay locked in the Save.</p>
            <div className="mt-1 text-xs text-slate-500">{activeSession?.dateISO||weekend.qualifyingDate} · {weekend.qualifying_rule_snapshot?.strategy?.replaceAll("_"," ")||"era rules"}</div>
          </div>
          <button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={()=>perform(runQualifying)}>
            {busy?"Running…":`Run ${activeSession?.label||"Qualifying"}`}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">
          <div className="border rounded-lg p-3"><div className="text-xs text-slate-500">Entrants</div><div className="font-semibold">{confirmedEntrants.length}</div></div>
          <div className="border rounded-lg p-3"><div className="text-xs text-slate-500">Race grid</div><div className="font-semibold">{Number.isFinite(qualifyingCutoff)?qualifyingCutoff:"—"}</div></div>
          <div className="border rounded-lg p-3"><div className="text-xs text-slate-500">Sessions</div><div className="font-semibold">{qualifyingSessions.length}</div></div>
          <div className="border rounded-lg p-3"><div className="text-xs text-slate-500">Format</div><div className="font-semibold capitalize">{String(weekend.qualifying_rule_snapshot?.strategy||"").replaceAll("_"," ")}</div></div>
        </div>

        <div className="mt-3 grid gap-2 lg:grid-cols-3">
          <div className="rounded-lg border border-sky-500/20 bg-sky-500/[0.06] p-3">
            <div className="text-[10px] uppercase tracking-wide text-sky-300">Session weather briefing</div>
            <div className="mt-1 text-sm font-semibold">{String(activeQualifyingForecast?.predicted_state||activeQualifyingWeather?.state||"UNKNOWN").replaceAll("_"," ")}</div>
            <div className="mt-1 text-xs text-slate-400">
              Rain {Number(activeQualifyingForecast?.rain_chance_pct??0).toFixed(0)}%
              {Number.isFinite(Number(activeQualifyingForecast?.air_temp_c))?<> · Air {Number(activeQualifyingForecast.air_temp_c).toFixed(0)}°C ±{Number(activeQualifyingForecast.temperature_range_c||0).toFixed(0)}°</>:null}
              {Number.isFinite(Number(activeQualifyingForecast?.confidence_pct))?<> · confidence {Number(activeQualifyingForecast.confidence_pct).toFixed(0)}%</>:null}
            </div>
          </div>
          <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3">
            <div className="text-[10px] uppercase tracking-wide text-slate-500">Circuit briefing</div>
            <div className="mt-1 text-sm font-semibold">{Number(practiceTrackInputs.lap_length_km||0).toFixed(2)} km</div>
            <div className="mt-1 text-xs text-slate-400">Tyre wear {Math.round(Number(practiceTrackInputs.tyre_wear||0))}/100 · overtaking difficulty {Math.round(Number(practiceTrackInputs.overtaking_difficulty||0))}/100</div>
          </div>
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.05] p-3">
            <div className="text-[10px] uppercase tracking-wide text-amber-300">Team qualifying briefing</div>
            <div className="mt-1 grid gap-1 text-xs">
              {playerEntrants.map((entry)=>{
                const impact=practiceWeekendImpact(gs,entry.driver_id);
                const saved=classification.find((row)=>String(row.driver_id)===String(entry.driver_id));
                return <div key={entry.driver_id} className="flex items-center justify-between gap-2"><span>{driverName(drivers,entry.driver_id)}</span><span className="text-slate-400">{saved?("P"+saved.position+" · "+formatLapTime(saved.best_time_ms)):("Practice Q impact "+signedValue(impact.qualifying))}</span></div>;
              })}
            </div>
          </div>
        </div>

        {completedQualifyingSessions.length>0&&(
          <div className="mt-4 grid gap-4">
            {completedQualifyingSessions.map((session)=>(
              <QualifyingTable key={session.id} title={session.label+" — saved classification"} rows={session.results||[]} drivers={drivers} teams={teams} playerTeamId={playerTeamId} session={session}/>
            ))}
          </div>
        )}

      </div>
    )}

    {activeWindow==="qualifying"&&weekend.phase==="qualifying_wait"&&(
      <div className="rounded-xl border border-white/10 bg-[#11161f] p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
          <div className="text-xs text-slate-400">
            <span className="font-semibold text-slate-100">{lastCompletedQualifyingSession?.label||"Qualifying"} complete</span>
            <span className="mx-2 text-slate-700">·</span>
            {lastCompletedQualifyingSession?.results?.length||classification.length} classified
          </div>
          <button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-3 py-1.5 text-xs font-semibold disabled:opacity-50" onClick={continueRaceWeekend}>
            {busy
              ?"Continuing…"
              :weekend.qualifying?.status==="completed"
                ?"Continue to Strategy"
                :activeSession?.dateISO===gs?.currentDateISO
                  ?"Continue to next session"
                  :"Advance toward next session"}
          </button>
        </div>
        {lastCompletedQualifyingSession&&(
          <div className="mt-2">
            <QualifyingTable
              title={(weekend.qualifying?.status==="completed"?"Overall Qualifying":"Session")+" — classification"}
              rows={lastCompletedQualifyingSession.results||[]}
              drivers={drivers}
              teams={teams}
              playerTeamId={playerTeamId}
              session={lastCompletedQualifyingSession}
              overall={weekend.qualifying?.status==="completed"}
              cutoff={weekend.qualifying?.status==="completed"?qualifyingCutoff:null}
            />
          </div>
        )}
      </div>
    )}
  </>;
}
