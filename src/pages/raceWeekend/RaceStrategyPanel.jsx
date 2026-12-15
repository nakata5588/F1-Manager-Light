// src/pages/raceWeekend/RaceStrategyPanel.jsx
// Race strategy: tyres, pit plan, pace and fuel before and during the race.
import React from "react";
import { PIT_PLANS, RACE_PACE_MODES, tyresForTeam, legalTyresForChosenDrySpecification } from "../../engine/RaceStrategyEngine.js";
import { practiceWeekendImpact } from "../../domain/driverPerformance.js";
import { Droplets } from "lucide-react";
import { driverName, teamName, tyreName, currentFatigue, TyreCompoundIcon, impactDescriptor, WeatherStateIcon } from "./format.jsx";

export default function RaceStrategyPanel({
  activeWindow,
  classification,
  constructorStandingById,
  driverStandingById,
  drivers,
  gs,
  lastObservedWeather,
  playerEntrants,
  playerTeamId,
  practiceTrackInputs,
  previousGpWinners,
  qualifyingOverperformers,
  raceStrategy,
  setRaceStrategy,
  strategyForecastWindows,
  strategyFormLeaders,
  strategyRaceForecast,
  strategyTeamForecast,
  teams,
}){
  return <>
    <div className={(activeWindow==="strategy"?"":"hidden ")+"rounded-xl border border-white/10 bg-[#11161f] p-5 shadow-xl"}>
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
        <div>
          <h3 className="font-semibold">Race Strategy · Control Station</h3>
          <p className="text-sm text-slate-400 mt-1">
            The race now resolves tyre life, temperature, weather transitions and pit losses lap by lap. Strategy rules are locked to this era.
          </p>
        </div>
        <div className="text-xs text-slate-500 md:text-right">
          <div>{raceStrategy?.rules_snapshot?.label||"Era rules"}</div>
          <div>{raceStrategy?.track_snapshot?.laps||"—"} laps · pit loss {Number(raceStrategy?.track_snapshot?.pit_lane_loss_s||0).toFixed(1)}s</div>
        </div>
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2">
        <div className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-slate-300">
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Current Weather</div>
          <div className="mt-1 font-semibold">{String(lastObservedWeather?.state||"UNKNOWN").replaceAll("_"," ")}</div>
          <div className="mt-0.5 text-xs text-slate-500">
            {lastObservedWeather
              ?`Air ${Number(lastObservedWeather.air_temp_c||0).toFixed(0)}°C · Track ${Number(lastObservedWeather.track_temp_c||0).toFixed(0)}°C · wetness ${Math.round(Number(lastObservedWeather.track?.end_wetness||0)*100)}%`
              :"Awaiting observed qualifying conditions."}
          </div>
        </div>
        <div className="rounded-lg border border-sky-500/20 bg-sky-500/[0.08] px-3 py-2 text-sm text-sky-100">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-sky-300"><Droplets className="h-3.5 w-3.5"/>Team Forecast</div>
          <div className="mt-1 font-semibold">{strategyTeamForecast.message}</div>
          <div className="mt-0.5 text-xs text-sky-200/70">
            {String(strategyTeamForecast.predicted_state||"UNKNOWN").replaceAll("_"," ")} · rain {Number(strategyTeamForecast.rain_chance_pct||0).toFixed(0)}%
            {Number.isFinite(Number(strategyTeamForecast.confidence_pct))?<>{" · confidence "}{Number(strategyTeamForecast.confidence_pct).toFixed(0)}%</>:null}
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-2 lg:grid-cols-4">
        <div className="rounded-lg border border-white/10 bg-[#171d27] p-3">
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Circuit / race</div>
          <div className="mt-1 font-semibold">{Number(raceStrategy?.track_snapshot?.laps||0)} laps · {Number(raceStrategy?.track_snapshot?.lap_length_km||practiceTrackInputs.lap_length_km||0).toFixed(2)} km</div>
          <div className="mt-1 text-xs text-slate-400">Pit loss {Number(raceStrategy?.track_snapshot?.pit_lane_loss_s||0).toFixed(1)}s · tyre wear {Math.round(Number(raceStrategy?.track_snapshot?.tyre_wear||practiceTrackInputs.tyre_wear||0))}/100</div>
        </div>
        <div className="rounded-lg border border-violet-500/20 bg-violet-500/[0.05] p-3">
          <div className="text-[10px] uppercase tracking-wide text-violet-300">Race watchlist</div>
          <div className="mt-1 grid gap-1.5 text-xs">
            {strategyFormLeaders.slice(0,2).map((row)=><div key={"form-"+row.driver_id} className="flex justify-between gap-2"><span>{driverName(drivers,row.driver_id)}</span><span className="text-emerald-300">{row.form.label} form</span></div>)}
            {qualifyingOverperformers.slice(0,1).map((row)=><div key={"q-"+row.driver_id} className="flex justify-between gap-2"><span>{driverName(drivers,row.driver_id)}</span><span className="text-sky-300">Q +{row.delta.toFixed(1)} vs expectation</span></div>)}
            {previousGpWinners.slice(0,1).map((row)=><div key={"win-"+row.driver_id} className="flex justify-between gap-2"><span>{driverName(drivers,row.driver_id)}</span><span className="text-amber-300">{row.wins} prior Save win{row.wins===1?"":"s"} here</span></div>)}
            {!strategyFormLeaders.length&&!qualifyingOverperformers.length&&!previousGpWinners.length?<div className="text-slate-500">Insufficient race history for a form-based watchlist.</div>:null}
          </div>
        </div>
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05] p-3">
          <div className="text-[10px] uppercase tracking-wide text-emerald-300">Team weekend summary</div>
          <div className="mt-1 grid gap-1 text-xs">
            {playerEntrants.map((entry)=>{
              const q=classification.find((row)=>String(row.driver_id)===String(entry.driver_id));
              const impact=practiceWeekendImpact(gs,entry.driver_id);
              return <div key={entry.driver_id} className="flex justify-between gap-2"><span>{driverName(drivers,entry.driver_id)}</span><span className="text-slate-400">{(q?"Grid P"+q.position:"No Q time")+" · "+impactDescriptor(impact.race).short}</span></div>;
            })}
          </div>
        </div>
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.05] p-3">
          <div className="text-[10px] uppercase tracking-wide text-amber-300">Championship</div>
          <div className="mt-1 grid gap-1 text-xs">
            <div className="flex justify-between gap-2 font-semibold"><span>{teamName(teams,playerTeamId)}</span><span>{constructorStandingById.get(playerTeamId)?"P"+constructorStandingById.get(playerTeamId).position+" · "+constructorStandingById.get(playerTeamId).points+" pts":"—"}</span></div>
            {playerEntrants.map((entry)=>{
              const standing=driverStandingById.get(String(entry.driver_id));
              return <div key={entry.driver_id} className="flex justify-between gap-2"><span>{driverName(drivers,entry.driver_id)}</span><span className="text-slate-400">{standing?"P"+standing.position+" · "+standing.points+" pts":"—"}</span></div>;
            })}
          </div>
        </div>
      </div>

      <div className="mt-2 rounded-lg border border-sky-500/20 bg-[#0d1720] p-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-wide text-sky-300">Full team race forecast</div>
            <div className="mt-1 text-xs text-slate-400">{strategyTeamForecast.message}</div>
          </div>
          <div className="text-right text-[10px] text-slate-500">Rain {Number((strategyRaceForecast?.rain_chance_pct??strategyTeamForecast.rain_chance_pct)||0).toFixed(0)}% · confidence {Number((strategyRaceForecast?.confidence_pct??strategyTeamForecast.confidence_pct)||0).toFixed(0)}%</div>
        </div>
        <div className="mt-2 grid gap-1 sm:grid-cols-2 xl:grid-cols-4">
          {strategyForecastWindows.map((window,index)=><div key={index} className="flex items-center gap-2 rounded border border-white/10 bg-white/[0.035] px-2 py-2">
            <span className="text-sky-300"><WeatherStateIcon state={window.state} className="h-4 w-4"/></span>
            <div className="min-w-0">
              <div className="text-[10px] text-slate-500">L{window.from}–L{window.to}</div>
              <div className="truncate text-xs font-semibold">{window.label}</div>
            </div>
          </div>)}
        </div>
      </div>

      <div className="mt-4 grid gap-3">
        {playerEntrants.map((entry)=>{
          const did=String(entry.driver_id);
          const selection=raceStrategy?.selections?.[did]||{};
          const tyres=tyresForTeam(gs,String(entry.team_id??""));
          const dryLock=Boolean(raceStrategy?.rules_snapshot?.dry_specification_locked);
          const nextTyres=legalTyresForChosenDrySpecification(tyres,selection.start_tyre_id,dryLock);
          const supplier=gs?.raceStrategyWorld?.teamSuppliers?.[String(entry.team_id??"")]||tyres[0]?.supplier||"—";
          return <div key={did} className="border border-white/10 rounded-xl bg-black/15 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-medium">{driverName(drivers,did)}</div>
                <div className="text-xs text-slate-500">{supplier} · fatigue {currentFatigue(gs,did).toFixed(0)}/100</div>
              </div>
              <div className="text-xs text-slate-500">{raceStrategy?.rules_snapshot?.notes}</div>
            </div>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-2">
              <label className="text-xs text-slate-400">Start tyre
                <div className="mt-1 flex items-center gap-2">
                  <TyreCompoundIcon compound={tyreName(tyres,selection.start_tyre_id)} size={30}/>
                  <select className="min-w-0 flex-1 border border-white/10 bg-[#0f141d] text-slate-100 rounded-lg px-2 py-2 text-sm" value={selection.start_tyre_id||""} onChange={(e)=>setRaceStrategy(did,{start_tyre_id:e.target.value})}>
                    {tyres.map((tyre)=><option key={tyre.tyre_id} value={tyre.tyre_id}>{tyre.compound_name}</option>)}
                  </select>
                </div>
              </label>
              <label className="text-xs text-slate-400">Pace
                <select className="mt-1 w-full border border-white/10 bg-[#0f141d] text-slate-100 rounded-lg px-2 py-2 text-sm" value={selection.pace_mode||"balanced"} onChange={(e)=>setRaceStrategy(did,{pace_mode:e.target.value})}>
                  {Object.values(RACE_PACE_MODES).map((mode)=><option key={mode.id} value={mode.id}>{mode.label}</option>)}
                </select>
              </label>
              <label className="text-xs text-slate-400">Pit plan
                <select className="mt-1 w-full border border-white/10 bg-[#0f141d] text-slate-100 rounded-lg px-2 py-2 text-sm" value={selection.pit_plan||"adaptive"} onChange={(e)=>setRaceStrategy(did,{pit_plan:e.target.value})}>
                  {Object.values(PIT_PLANS).map((plan)=><option key={plan.id} value={plan.id}>{plan.label}</option>)}
                </select>
              </label>
              <label className="text-xs text-slate-400">{dryLock?"Next tyre (same dry compound)":"Next tyre"}
                <div className="mt-1 flex items-center gap-2">
                  <TyreCompoundIcon compound={tyreName(tyres,selection.next_tyre_id||selection.start_tyre_id)} size={30}/>
                  <select className="min-w-0 flex-1 border border-white/10 bg-[#0f141d] text-slate-100 rounded-lg px-2 py-2 text-sm" value={selection.next_tyre_id||selection.start_tyre_id||""} onChange={(e)=>setRaceStrategy(did,{next_tyre_id:e.target.value})}>
                    {nextTyres.map((tyre)=><option key={tyre.tyre_id} value={tyre.tyre_id}>{tyre.compound_name}</option>)}
                  </select>
                </div>
              </label>
              {selection.pit_plan==="one_stop"?(
                <label className="text-xs text-slate-400">Target tyre-stop lap
                  <input className="mt-1 w-full border border-white/10 bg-[#0f141d] text-slate-100 rounded-lg px-2 py-2 text-sm" type="number" min="2" max={Math.max(2,Number(raceStrategy?.track_snapshot?.laps||3)-2)} value={selection.planned_stop_lap||Math.round(Number(raceStrategy?.track_snapshot?.laps||0)/2)} onChange={(e)=>setRaceStrategy(did,{planned_stop_lap:Number(e.target.value)})}/>
                </label>
              ):null}
              {raceStrategy?.rules_snapshot?.refuelling_allowed?(
                <label className="text-xs text-slate-400">Fuel plan
                  <select className="mt-1 w-full border border-white/10 bg-[#0f141d] text-slate-100 rounded-lg px-2 py-2 text-sm" value={selection.fuel_plan||"balanced"} onChange={(e)=>setRaceStrategy(did,{fuel_plan:e.target.value})}>
                    <option value="light_start">
                      {raceStrategy?.rules_snapshot?.refuelling_style==="optional_experimental"
                        ?"Light start / one refuel"
                        :"Light start / shorter fuel stints"}
                    </option>
                    <option value="balanced">
                      {raceStrategy?.rules_snapshot?.refuelling_style==="optional_experimental"
                        ?"Balanced / no planned refuel"
                        :"Balanced / mid-race refuel"}
                    </option>
                    <option value="heavy_start">
                      {raceStrategy?.rules_snapshot?.refuelling_style==="optional_experimental"
                        ?"Heavy start / no planned refuel"
                        :"Heavy start / later refuel"}
                    </option>
                  </select>
                  <div className="mt-1 text-[10px] text-slate-500">
                    {raceStrategy?.rules_snapshot?.refuelling_style==="optional_experimental"
                      ?"Refuelling is available in this era but remains an optional strategy."
                      :"Refuelling is available and forms part of normal fuel-load strategy in this era."}
                  </div>
                </label>
              ):(
                <div className="text-xs text-slate-500 border rounded-lg px-2 py-2">In-race refuelling is prohibited in this era.</div>
              )}
            </div>
          </div>;
        })}
      </div>
      <div className="mt-3 text-xs text-slate-500">
        AI Teams use the same tyre, weather, pit-loss and era-rule model. In classic eras they prefer non-stop races unless degradation or weather makes a stop worthwhile.
      </div>
    </div>
  </>;
}
