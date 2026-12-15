// src/pages/raceWeekend/PracticeSummaryPanel.jsx
// Practice summary once the session is over.
import React from "react";
import { conditionModifierBreakdown, practiceWeekendImpact } from "../../domain/driverPerformance.js";
import { DriverPortrait } from "../../components/entity/EntityVisuals.jsx";
import { Car } from "lucide-react";
import { driverObject, driverName, fatigueTone, wearTone, signedValue, impactDescriptor, indexDescriptor } from "./format.jsx";

export default function PracticeSummaryPanel({
  activeSession,
  activeWindow,
  busy,
  continueRaceWeekend,
  drivers,
  gs,
  playerPracticeResults,
  weekend,
}){
  return <>
    {activeWindow==="practice"&&Boolean(weekend.practice)&&weekend.phase!=="practice"&&(
      <div className="rounded-xl border border-white/10 bg-[#11161f] p-5 shadow-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Session review</div>
            <h3 className="mt-1 text-lg font-semibold">Practice Complete</h3>
            <p className="text-sm text-slate-400 mt-1">Session outcomes from managed Practice or Quick Simulate. Setup and knowledge are estimates; focus modifiers are not lap-time seconds. Weather relevance describes similarity between Practice and forecast conditions, not driver performance.</p>
          </div>
          {weekend.phase==="practice_complete"&&<button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={continueRaceWeekend}>
            {busy?"Continuing…":activeSession?.dateISO===gs?.currentDateISO?"Continue to Qualifying":"Advance to Qualifying"}
          </button>}
        </div>

        {(()=>{
          const inputs=weekend.practice?.track_profile?.inputs||{};
          const crash=indexDescriptor(inputs.crash_risk);
          const overtake=indexDescriptor(inputs.overtaking_difficulty);
          const wear=indexDescriptor(inputs.tyre_wear);
          return <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4 text-sm">
            <div className="rounded-lg border border-white/10 bg-[#171d27] px-2 py-1">
              <div className="text-[10px] uppercase tracking-wide text-slate-500">Crash Risk Index</div>
              <div className={"mt-1 text-xl font-bold "+crash.tone}>{Math.round(Number(inputs.crash_risk)||0)}/100</div>
              <div className="text-xs text-slate-400">{crash.level} incident-proneness. This is not a {Math.round(Number(inputs.crash_risk)||0)}% crash probability.</div>
            </div>
            <div className="rounded-lg border border-white/10 bg-[#171d27] px-2 py-1">
              <div className="text-[10px] uppercase tracking-wide text-slate-500">Overtaking Difficulty</div>
              <div className={"mt-1 text-xl font-bold "+overtake.tone}>{Math.round(Number(inputs.overtaking_difficulty)||0)}/100</div>
              <div className="text-xs text-slate-400">{overtake.level} difficulty. Higher means passing is harder, not a percentage chance.</div>
            </div>
            <div className="rounded-lg border border-white/10 bg-[#171d27] px-2 py-1">
              <div className="text-[10px] uppercase tracking-wide text-slate-500">Tyre Wear Index</div>
              <div className={"mt-1 text-xl font-bold "+wear.tone}>{Math.round(Number(inputs.tyre_wear)||0)}/100</div>
              <div className="text-xs text-slate-400">{wear.level} circuit demand on tyres; used by degradation and strategy models.</div>
            </div>
            <div className="rounded-lg border border-white/10 bg-[#171d27] px-2 py-1">
              <div className="text-[10px] uppercase tracking-wide text-slate-500">Lap Length</div>
              <div className="mt-1 text-xl font-bold text-sky-300">{Number(inputs.lap_length_km||0).toFixed(2)} km</div>
              <div className="text-xs text-slate-400">Physical circuit length used for race distance and session calculations.</div>
            </div>
          </div>;
        })()}

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {playerPracticeResults.map((row)=>{
            const fatigueAfter=Number(row.fatigue_after??row.fatigue_cost??0);
            const practiceImpact=practiceWeekendImpact(gs,row.driver_id);
            const conditionImpact=conditionModifierBreakdown(gs,row.driver_id);
            return <div key={row.driver_id} className="rounded-xl border border-white/10 bg-[#171d27] p-4">
              <div className="flex items-start gap-3">
                <DriverPortrait driver={driverObject(drivers,row.driver_id)||{display_name:driverName(drivers,row.driver_id)}} size="h-14 w-14" className="ring-white/10"/>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{driverName(drivers,row.driver_id)}</div>
                  <div className="text-xs text-slate-500">{row.programme_label}</div>
                  <p className="mt-1 text-sm text-slate-300">{row.feedback}</p>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded bg-emerald-500/10 p-2 text-emerald-300"><div className="text-[10px] uppercase opacity-70" title="Estimated closeness of the current car setup to the circuit target.">Setup quality</div><div className="text-lg font-bold">{Math.round(row.setup_quality)}%</div></div>
                <div className="rounded bg-blue-500/10 p-2 text-blue-300"><div className="text-[10px] uppercase opacity-70" title="How confidently the team has learned the setup target during Practice.">Setup knowledge</div><div className="text-lg font-bold">{Math.round(row.setup_knowledge)}%</div></div>
                <div className="rounded bg-cyan-500/10 p-2 text-cyan-300"><div className="text-[10px] uppercase opacity-70" title="Weather similarity between Practice and Race; not race pace or performance.">Race weather similarity</div><div className="text-lg font-bold">{Number(row.race_weather_relevance??0).toFixed(0)}%</div></div>
                <div className="rounded bg-violet-500/10 p-2 text-violet-300"><div className="text-[10px] uppercase opacity-70" title="Weather similarity between Practice and Qualifying; not qualifying pace or performance.">Qualifying weather similarity</div><div className="text-lg font-bold">{Number(row.qualifying_weather_relevance??0).toFixed(0)}%</div></div>
              </div>

              <div className="mt-3 rounded-lg border border-sky-400/15 bg-sky-400/[0.04] px-3 py-2 text-xs text-slate-300">
                <div className="font-semibold text-sky-300">Engineering debrief</div>
                <p className="mt-1">{row.feedback||"No specific setup adjustment identified."}</p>
                <p className="mt-1 text-slate-400">{Number(row.setup_knowledge||0)<75?"Setup knowledge is still limited; treat setup estimates with caution. ":"Setup learning provides a stronger basis for the next session. "}{Number(row.race_weather_relevance??0)<60?"Race conditions differ substantially from Practice; race-pace preparation may transfer less reliably. ":"Race weather is relatively similar to Practice conditions. "}{Number(row.qualifying_weather_relevance??0)<60?"Qualifying conditions may also differ; be cautious when interpreting one-lap gains.":"Qualifying weather is relatively similar to Practice conditions."}</p>
                <p className="mt-1 text-slate-500">Advisory only: no automatic setup change, tyre forecast or reliability repair has been applied.</p>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                <span className="rounded bg-white/[0.05] px-2 py-1 text-slate-300">Preparation +{Number(row.preparation_gain).toFixed(1)}</span>
                <span className={"rounded px-2 py-1 "+fatigueTone(fatigueAfter)}>Fatigue {Number(row.fatigue_before??0).toFixed(0)} → {fatigueAfter.toFixed(0)}</span>
                <span className="rounded bg-white/[0.05] px-2 py-1 text-slate-300">Learning {Number(row.fatigue_efficiency??100).toFixed(0)}%</span>
                <span className="rounded bg-amber-500/10 px-2 py-1 text-amber-300">Wear +{Number(row.component_wear?.total_wear??0).toFixed(1)}</span>
              </div>

              <div className="mt-3 rounded-lg border border-cyan-500/20 bg-cyan-500/[0.04] p-3">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-cyan-300">Session gains & costs · {Number(row.managed_stints||0)>0?"Managed Practice":"Quick Simulate"}</div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                  <div><div className="text-slate-400">Preparation gained</div><div className="font-semibold text-emerald-300">+{Number(row.preparation_gain||0).toFixed(1)}</div></div>
                  <div><div className="text-slate-400">Qualifying focus earned</div><div className="font-semibold text-sky-300">+{Number(row.qualifying_bonus||0).toFixed(3)}</div></div>
                  <div><div className="text-slate-400">Race focus earned</div><div className="font-semibold text-sky-300">+{Number(row.race_bonus||0).toFixed(3)}</div></div>
                  <div><div className="text-slate-400">Final setup quality</div><div className="font-semibold">{Number(row.setup_quality||0).toFixed(1)}/100</div></div>
                  <div><div className="text-slate-400">Final setup knowledge</div><div className="font-semibold">{Number(row.setup_knowledge||0).toFixed(1)}/100</div></div>
                  <div><div className="text-slate-400">Fatigue cost</div><div className="font-semibold text-amber-300">+{Number(row.fatigue_cost||0).toFixed(1)}</div></div>
                </div>
                {Number(row.managed_stints||0)>0&&<p className="mt-2 text-[11px] text-slate-400">{row.managed_stints} recorded running minutes · focus rewards summed across all selected programmes. Component wear is applied as the session proceeds.</p>}
                <p className="mt-1 text-[11px] text-slate-500">Mileage means relative running distance, not a lap counter. Actual laps and lap times require a separate timing model.</p>
              </div>

              <div className="mt-3 rounded-lg border border-white/10 bg-[#0f141d] p-3">
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Weekend performance effect</div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {(()=>{
                    const impact=impactDescriptor(practiceImpact.qualifying);
                    return <div title={"Internal qualifying modifier "+signedValue(practiceImpact.qualifying)} className={"rounded-lg border p-2 "+impact.tone}>
                      <div className="text-[10px] uppercase opacity-70">Qualifying impact</div>
                      <div className="mt-1 text-sm font-bold">{impact.short}</div>
                      <div className="text-[10px] opacity-75">Expected effect on one-lap performance.</div>
                    </div>;
                  })()}
                  {(()=>{
                    const impact=impactDescriptor(practiceImpact.race);
                    return <div title={"Internal race modifier "+signedValue(practiceImpact.race)} className={"rounded-lg border p-2 "+impact.tone}>
                      <div className="text-[10px] uppercase opacity-70">Race impact</div>
                      <div className="mt-1 text-sm font-bold">{impact.short}</div>
                      <div className="text-[10px] opacity-75">Expected effect on race performance.</div>
                    </div>;
                  })()}
                  <div className={"rounded-lg border p-2 "+fatigueTone(fatigueAfter)}>
                    <div className="text-[10px] uppercase opacity-70">Driver cost</div>
                    <div className="mt-1 text-sm font-bold">Fatigue +{Math.max(0,fatigueAfter-Number(row.fatigue_before||0)).toFixed(0)}</div>
                    <div className="text-[10px] opacity-75">Ends Practice at {fatigueAfter.toFixed(0)}/100.</div>
                  </div>
                  <div className={"rounded-lg border p-2 "+wearTone(row.wear_factor)}>
                    <div className="text-[10px] uppercase opacity-70">Car cost / learning</div>
                    <div className="mt-1 text-sm font-bold">Wear +{Number(row.component_wear?.total_wear??0).toFixed(1)}</div>
                    <div className="text-[10px] opacity-75">Setup {Math.round(row.setup_quality)}% · knowledge {Math.round(row.setup_knowledge)}%.</div>
                  </div>
                </div>
                <div className="mt-2 text-[10px] leading-relaxed text-slate-500">
                  Decision: {row.programme_label}. {Number(row.reliability_diagnostic_bonus||0)>0?"Diagnostics focus was recorded; fault discovery is not yet wired. ":""}No hidden reliability boost is applied.
                </div>
              </div>

              {row.component_wear?.lowest_slot&&<div className="mt-2 text-xs text-slate-500">
                Lowest component: {String(row.component_wear.lowest_slot).replaceAll("_"," ")} · {Number(row.component_wear.lowest_condition??0).toFixed(1)}%.
              </div>}
              {Number(row.fatigue_performance_penalty_before||0)>0&&<div className="mt-2 text-xs text-amber-300">
                Pre-session fatigue reduced effective driver score by ~{Number(row.fatigue_performance_penalty_before).toFixed(1)}.
              </div>}
              {row.issue_note&&<div className="mt-2 rounded bg-amber-500/10 px-2 py-1.5 text-xs text-amber-300">{row.issue_note}</div>}
            </div>;
          })}
        </div>
      </div>
    )}
  </>;
}
