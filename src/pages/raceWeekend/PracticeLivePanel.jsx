// src/pages/raceWeekend/PracticeLivePanel.jsx
// Practice in progress: programmes, managed runs and feedback.
import React from "react";
import { PRACTICE_PROGRAMMES } from "../../engine/PracticeSetupEngine.js";
import { DriverPortrait } from "../../components/entity/EntityVisuals.jsx";
import { Activity, Car, Gauge, Pause, Play, Timer, Wrench } from "lucide-react";
import { driverObject, driverName, teamName, currentFatigue, fatigueTone, wearTone, programmeIntensity, signedValue, formatPracticeClock } from "./format.jsx";

export default function PracticeLivePanel({
  activeWindow,
  busy,
  drivers,
  gs,
  perform,
  playerEntrants,
  practiceActiveDrivers,
  practiceClockOffsetSec,
  practiceClockRunning,
  practiceClockSpeed,
  practiceHistoryExpanded,
  repairManagedCar,
  runPractice,
  setPracticeActiveDrivers,
  setPracticeClockRunning,
  setPracticeClockSpeed,
  setPracticeHistoryExpanded,
  setPracticeProgramme,
  teams,
  weekend,
}){
  return <>
    {activeWindow==="practice"&&weekend.phase==="practice"&&(
      <div className="rounded-xl border border-white/10 bg-[#11161f] p-5 shadow-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Session setup</div>
            <h3 className="mt-1 text-lg font-semibold">Practice Programmes</h3>
            <p className="text-sm text-slate-400 mt-1">Choose what each car should learn from Practice. The programme changes mileage, fatigue, wear and the type of preparation gained.</p>
          </div>
          <button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={()=>perform(runPractice)}>
            {busy?"Running…":"Quick Simulate & Finish Practice"}
          </button>
        </div>

        <div className="mt-4 rounded-lg border border-cyan-400/20 bg-cyan-400/[0.04] p-3">
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              <div className="font-semibold text-cyan-200">Manage Practice — running session trial</div>
              <div className="text-xs text-slate-400">Practice runs on a shared clock. Select the active driver, then Play. One-minute canonical slices accumulate setup, fatigue, preparation and wear. Both team cars can run simultaneously on the same shared clock. One-minute records are not completed laps.</div>
            </div>
            <span className="text-sm text-slate-300">{Number(weekend.managed_practice?.elapsed_minutes||0)} / {Number(weekend.managed_practice?.duration_minutes||60)} min completed</span>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded bg-slate-900 px-3 py-2 font-mono text-base text-white">Remaining {formatPracticeClock((Number(weekend.managed_practice?.duration_minutes||60)-Number(weekend.managed_practice?.elapsed_minutes||0))*60-practiceClockOffsetSec)}</span>
            <button className="rounded bg-cyan-700 px-3 py-2 text-white disabled:opacity-40" disabled={busy||Number(weekend.managed_practice?.elapsed_minutes||0)>=Number(weekend.managed_practice?.duration_minutes||60)} onClick={()=>setPracticeClockRunning(v=>!v)}>{practiceClockRunning?"Pause":"Play"}</button>
            {[1,4,8,16].map(speed=><button key={speed} className={"rounded px-2 py-2 "+(practiceClockSpeed===speed?"bg-cyan-700 text-white":"bg-slate-800 text-slate-300")} onClick={()=>setPracticeClockSpeed(speed)}>x{speed}</button>)}
            <button className="rounded bg-slate-800 px-3 py-2 text-slate-300" onClick={()=>setPracticeActiveDrivers([])}>Keep cars in garage</button>
            <span className="text-slate-400">{practiceActiveDrivers.length?"On track: "+practiceActiveDrivers.map(id=>driverName(drivers,id)).join(" + "):"No player car on track"}</span>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {playerEntrants.map(entry=>{
              const did=String(entry.driver_id);
              const state=weekend.managed_practice||{};
              const damaged=Boolean(state.repairs?.[did]);
              const remaining=Number(state.duration_minutes||60)-Number(state.elapsed_minutes||0);
              const stints=(state.stints||[]).filter(stint=>stint.driver_id===did);
              // The core stores minute-by-minute observations; the UI groups
              // consecutive minutes with the same programme into a single run.
              // A run is not a lap: no lap times are inferred from wall-clock.
              const runs=stints.reduce((groups,record)=>{
                const last=groups.at(-1);
                if(last&&last.programme_id===record.programme_id&&last.end_minute===record.start_minute){
                  last.end_minute=record.end_minute;
                  last.outcome=record.outcome;
                  last.minutes+=record.duration_minutes;
                }else{
                  groups.push({...record,minutes:record.duration_minutes});
                }
                return groups;
              },[]);
              return <div key={did} className="rounded-lg border border-white/10 bg-[#171d27] p-3">
                <div className="font-medium">{driverName(drivers,did)} · {runs.length} runs</div>
                <div className="mt-1 text-xs text-slate-400">{damaged?"Car requires inspection: "+state.repairs[did]:remaining<10?"Not enough session time for a 10-minute stint":"Ready for another stint"}</div>
                <div className="mt-2 flex gap-2">
                  <button className="rounded bg-cyan-700 px-3 py-2 text-xs text-white disabled:opacity-40" disabled={busy||damaged||remaining<1} onClick={()=>setPracticeActiveDrivers(ids=>ids.includes(did)?ids.filter(id=>id!==did):[...ids,did])}>{practiceActiveDrivers.includes(did)?"Return to garage":"Send on track"}</button>
                  {damaged&&<button className="rounded bg-amber-700 px-3 py-2 text-xs text-white disabled:opacity-40" disabled={busy||remaining<15} title={remaining<15?"Insufficient session time for repair":""} onClick={()=>perform(()=>repairManagedCar(did,15))}>Repair · 15 min</button>}
                </div>
                <div className="mt-3 space-y-2">
                  {runs.length>1&&<button className="text-xs text-cyan-300 underline" onClick={()=>setPracticeHistoryExpanded(previous=>({...previous,[did]:!previous[did]}))}>{practiceHistoryExpanded[did]?"Show latest only":`View all ${runs.length} runs`}</button>}
                  {(practiceHistoryExpanded[did]?runs:runs.slice(-1)).map(stint=><div key={stint.id} className="rounded border border-white/10 px-2 py-2 text-xs text-slate-300">
                    <div className="font-semibold">Run {stint.id.split("-").at(-1)} · {stint.start_minute}–{stint.end_minute} min · {stint.programme_id} · {stint.minutes} min</div>
                    <div>Setup {Number(stint.outcome?.setup_quality||0).toFixed(1)}/100 · Knowledge {Number(stint.outcome?.setup_knowledge||0).toFixed(1)}/100</div>
                    <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-400">
                      <span>Preparation +{Number(stint.outcome?.preparation_gain||0).toFixed(1)}</span>
                      <span>Fatigue +{Number(stint.outcome?.fatigue_cost||0).toFixed(1)}</span>
                      <span>Wear factor ×{Number(stint.outcome?.wear_factor||0).toFixed(2)} (session)</span>
                      <span>Mileage factor ×{Number(stint.outcome?.mileage_factor||0).toFixed(2)} (session)</span>
                      <span>Qualifying focus +{Number(stint.outcome?.qualifying_bonus||0).toFixed(3)}</span>
                      <span>Race focus +{Number(stint.outcome?.race_bonus||0).toFixed(3)}</span>
                      <span>Diagnostics ×{Number(stint.outcome?.reliability_diagnostic_bonus||0).toFixed(2)}</span>
                      <span>Weather: {stint.outcome?.weather_state||"Unknown"} · wetness {Number(stint.outcome?.track_wetness||0).toFixed(0)}%</span>
                    </div>
                    <div className="mt-1 text-cyan-200">{stint.outcome?.feedback}</div>
                    {stint.outcome?.issue_note&&<div className="text-amber-300">{stint.outcome.issue_note}</div>}
                  </div>)}
                </div>
              </div>;
            })}
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {playerEntrants.map((entry)=>{
            const did=String(entry.driver_id);
            const selected=weekend.practice_selections?.[did]||"balanced";
            const programme=PRACTICE_PROGRAMMES[selected]||PRACTICE_PROGRAMMES.balanced;
            const fatigue=currentFatigue(gs,did);
            const intensity=programmeIntensity(programme);
            const driver=driverObject(drivers,did);
            return <div key={did} className="rounded-xl border border-white/10 bg-[#171d27] p-4">
              <div className="flex items-start gap-3">
                <DriverPortrait driver={driver||{display_name:driverName(drivers,did)}} size="h-16 w-16" className="ring-white/10"/>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-lg">{driverName(drivers,did)}</div>
                      <div className="text-xs text-slate-500">{teamName(teams,entry.team_id)}</div>
                    </div>
                    <select
                      className="border border-white/10 bg-[#0d1118] text-slate-100 rounded-lg px-3 py-2 text-sm min-w-[180px]"
                      value={selected}
                      onChange={(e)=>setPracticeProgramme(did,e.target.value)}
                    >
                      {Object.values(PRACTICE_PROGRAMMES).map((item)=><option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </div>
                  <p className="mt-2 text-sm text-slate-400">{programme.description}</p>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
                <div className={"rounded-lg border p-3 "+fatigueTone(fatigue)}>
                  <div className="flex items-center gap-1.5 opacity-80"><Activity className="h-3.5 w-3.5"/>Fatigue</div>
                  <div className="mt-1 text-lg font-bold">{fatigue.toFixed(0)}<span className="text-xs font-normal">/100</span></div>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
                  <div className="flex items-center gap-1.5 text-slate-500"><Gauge className="h-3.5 w-3.5"/>Session intensity</div>
                  <div className={"mt-1 text-lg font-bold "+intensity.tone}>{intensity.label}</div>
                  <div className="text-[10px] text-slate-500">Expected fatigue +{programme.fatigue}</div>
                </div>
                <div className="rounded-lg border border-cyan-500/20 bg-cyan-500/10 p-3 text-cyan-300">
                  <div className="flex items-center gap-1.5 opacity-80"><Timer className="h-3.5 w-3.5"/>Mileage</div>
                  <div className="mt-1 text-lg font-bold">×{Number(programme.mileageFactor??1).toFixed(2)}</div>
                  <div className="text-[10px] opacity-70">relative running distance</div>
                </div>
                <div className={"rounded-lg border p-3 "+wearTone(programme.wearFactor)}>
                  <div className="flex items-center gap-1.5 opacity-80"><Wrench className="h-3.5 w-3.5"/>Component wear</div>
                  <div className="mt-1 text-lg font-bold">×{Number(programme.wearFactor??1).toFixed(2)}</div>
                  <div className="text-[10px] opacity-70">relative wear rate</div>
                </div>
              </div>

              <div className="mt-3 border-t border-white/10 pt-3">
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Selected programme — projected multipliers (not cumulative results)</div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <span title="Multiplies how quickly the setup converges toward the circuit target." className="rounded bg-violet-500/10 px-2 py-1 text-violet-300">Setup learning ×{Number(programme.learningMultiplier||1).toFixed(2)}</span>
                  <span title="Programme qualifying bonus; weather relevance is applied after Practice." className="rounded bg-sky-500/10 px-2 py-1 text-sky-300">Qualifying focus {signedValue(programme.qualifyingBonus||0)}</span>
                  <span title="Programme race bonus; weather relevance is applied after Practice." className="rounded bg-emerald-500/10 px-2 py-1 text-emerald-300">Race focus {signedValue(programme.raceBonus||0)}</span>
                  <span title="Stored diagnostic focus. No hidden reliability increase or automatic repair." className="rounded bg-amber-500/10 px-2 py-1 text-amber-300">Diagnostics focus ×{Number(programme.reliabilityBonus||0).toFixed(2)}</span>
                </div>

              </div>
            </div>;
          })}
        </div>

        <div className="mt-4 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-500">
          Session intensity replaces the old “Practice Load” label: it summarises how demanding the selected programme is for the driver. Component selection/test parts will only be added once they are connected to real Car/Development effects.
        </div>
      </div>
    )}
  </>;
}
