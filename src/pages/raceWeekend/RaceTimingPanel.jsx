// src/pages/raceWeekend/RaceTimingPanel.jsx
// Detailed race timing.
import React from "react";
import { DriverPortrait, TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import { driverObject, driverName, teamName, tyreName, formatLapTime, formatInterval, formatLiveRaceLeaderGap, positionDelta, pitWindowLabel, paceLabel, signedLapDelta, lapDeltaTone, conditionTone, paceTone, temperatureTone, formatTyreAge, TyreCompoundBadge, tyreTone } from "./format.jsx";

export default function RaceTimingPanel({
  activeWindow,
  drivers,
  gs,
  liveBestSectors,
  liveRows,
  liveTimingMode,
  playerTeamId,
  raceViewModel,
  selectedLiveDriverId,
  setLiveTimingMode,
  setSelectedLiveDriverId,
  teams,
  weekend,
}){
  return <>
    {activeWindow==="detailed_timing"&&weekend.phase==="race"&&raceViewModel&&(
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#11161f] text-slate-100 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0b1017] px-4 py-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">Live Race Data</div>
            <h3 className="mt-0.5 text-base font-semibold">Detailed Timing</h3>
            <div className="text-[10px] text-slate-500">Full classification, sectors, tyres and strategy detail. Select a row to keep that driver selected in Race View.</div>
          </div>
          <div className="text-right text-[10px] text-slate-500">
            <div>L{raceViewModel.current_lap||0}/{raceViewModel.total_laps||0}{Number(raceViewModel.current_sector)>0?` · S${raceViewModel.current_sector}`:""}</div>
            <div>{String(raceViewModel.current_control||"GREEN").replaceAll("_"," ")}</div>
          </div>
        </div>
        <div className="border-b border-white/10 bg-[#0c1118] px-4 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex rounded-lg border border-white/10 bg-black/20 p-1">
              {[
                ["overall","Overall"],
                ["timing","Timing"],
                ["tyres","Tyres"],
                ["strategy","Strategy"],
              ].map(([id,label])=>(
                <button
                  key={id}
                  type="button"
                  onClick={()=>setLiveTimingMode(id)}
                  className={
                    "rounded-md px-3 py-1.5 text-[11px] font-semibold transition "+
                    (liveTimingMode===id
                      ?"bg-slate-100 text-slate-950"
                      :"text-slate-400 hover:bg-white/[0.06] hover:text-slate-200")
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="text-[10px] text-slate-500">
              {liveTimingMode==="overall"
                ?"Race overview: position, gaps, tyres, stops and pace"
                :liveTimingMode==="timing"
                ?"Lap timing, sectors and gaps"
                :liveTimingMode==="tyres"
                  ?"Compound, tyre life and temperatures"
                  :"Pace, pit window and projected strategy outcome"}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table
            className="w-full text-xs"
            style={{minWidth:liveTimingMode==="overall"?"1120px":liveTimingMode==="timing"?"1040px":liveTimingMode==="tyres"?"820px":"900px"}}
          >
            <thead className="bg-[#171d27] text-slate-400 uppercase tracking-wide">
              <tr>
                <th className="sticky left-0 z-30 w-14 min-w-14 bg-[#171d27] px-2 py-2 text-right">Pos</th>
                <th className="sticky left-14 z-30 min-w-[210px] bg-[#171d27] px-3 py-2 text-left">Driver</th>
                {liveTimingMode==="overall"&&<>
                  <th className="px-2 py-2 text-right">Grid</th>
                  <th className="px-2 py-2 text-center">Net</th>
                  <th className="px-2 py-2 text-center">Δ Lap</th>
                  <th className="px-2 py-2 text-right">Interval</th>
                  <th className="px-2 py-2 text-right">Leader</th>
                  <th className="px-2 py-2 text-right">Δ Last</th>
                  <th className="px-2 py-2 text-center">Tyre</th>
                  <th className="px-2 py-2 text-right">Age</th>
                  <th className="px-2 py-2 text-right">Condition</th>
                  <th className="px-2 py-2 text-right">Stops</th>
                  <th className="px-2 py-2 text-center">Pace</th>
                </>}
                {liveTimingMode==="timing"&&<>
                  <th className="px-2 py-2 text-center">Δ Lap</th>
                  <th className="px-2 py-1.5 text-right">Interval</th>
                  <th className="px-2 py-1.5 text-right">Leader</th>
                  <th className="px-2 py-1.5 text-right">S1</th>
                  <th className="px-2 py-1.5 text-right">S2</th>
                  <th className="px-2 py-1.5 text-right">S3</th>
                  <th className="px-2 py-1.5 text-right">Last</th>
                  <th className="px-2 py-1.5 text-right">Δ Last</th>
                  <th className="px-2 py-1.5 text-right">Best</th>
                </>}
                {liveTimingMode==="tyres"&&<>
                  <th className="px-2 py-1.5 text-center">Tyre</th>
                  <th className="px-2 py-1.5 text-right">Age</th>
                  <th className="px-2 py-1.5 text-right">Condition</th>
                  <th className="px-2 py-1.5 text-right">Temp</th>
                  <th className="px-2 py-1.5 text-right">Stops</th>
                  <th className="px-2 py-1.5 text-right">Last Lap</th>
                </>}
                {liveTimingMode==="strategy"&&<>
                  <th className="px-2 py-1.5 text-center">Pace</th>
                  <th className="px-3 py-2 text-left">Pit Window</th>
                  <th className="px-2 py-1.5 text-right">Rejoin</th>
                  <th className="px-2 py-1.5 text-right">Traffic</th>
                  <th className="px-2 py-1.5 text-right">Projection</th>
                  <th className="px-2 py-1.5 text-right">Confidence</th>
                </>}
              </tr>
            </thead>
            <tbody>
              {liveRows.map((row,index)=>{
                const mine=String(row.team_id||"")===playerTeamId;
                const selected=String(row.driver_id||"")===String(selectedLiveDriverId||"");
                const s1Fast=Number(row.sector_1_ms)>0&&Number(row.sector_1_ms)===Number(liveBestSectors.sector_1_ms);
                const s2Fast=Number(row.sector_2_ms)>0&&Number(row.sector_2_ms)===Number(liveBestSectors.sector_2_ms);
                const s3Fast=Number(row.sector_3_ms)>0&&Number(row.sector_3_ms)===Number(liveBestSectors.sector_3_ms);
                const gridGain=Number(row.position_gain)||0;
                const lapGain=Number(row.position_change_last_lap)||0;
                const compound=row.tyre?.compound||tyreName(gs?.tyres,row.tyre?.tyre_id);
                const rowTone=row.retired
                  ?"bg-red-950/55 text-red-100"
                  :selected
                    ?"bg-sky-500/[0.12] ring-1 ring-inset ring-sky-300/25"
                    :mine
                      ?"bg-white/[0.07]"
                      :"hover:bg-white/[0.025]";
                const stickyTone=row.retired
                  ?"bg-red-950"
                  :mine
                    ?"bg-[#1a202b]"
                    :"bg-[#11161f]";
                const projectionBest=Number(row.projected_finish_best);
                const projectionWorst=Number(row.projected_finish_worst);
                const rejoinBest=Number(row.pit_rejoin_best);
                const rejoinWorst=Number(row.pit_rejoin_worst);
                return <tr onClick={()=>setSelectedLiveDriverId(String(row.driver_id||""))} className={"cursor-pointer border-t border-white/5 "+rowTone} key={row.driver_id}>
                  <td className={"sticky left-0 z-20 w-14 min-w-14 px-2 py-2 text-right text-sm font-bold "+stickyTone}>P{row.position??index+1}</td>
                  <td className={"sticky left-14 z-20 min-w-[210px] px-3 py-2 "+stickyTone}>
                    <div className="flex items-center gap-2 font-semibold text-slate-100">
                      {mine?<span title="Your Team" className="h-2.5 w-1 shrink-0 rounded-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.55)]"/>:null}
                      <DriverPortrait driver={driverObject(drivers,row.driver_id)||{display_name:driverName(drivers,row.driver_id)}} size="h-6 w-6" className="shrink-0 ring-white/10"/>
                      <span>{driverName(drivers,row.driver_id)}</span>
                      <TeamLogo teamId={String(row.team_id||"")} name={teamName(teams,row.team_id)} size="h-4 w-4" className="ml-auto shrink-0 p-0 opacity-70"/>
                    </div>
                    <div className="text-[9px] text-slate-500">
                      {teamName(teams,row.team_id)}
                    </div>
                    {row.retired?<div className="mt-0.5 text-[9px] font-semibold text-red-300">DNF · L{row.incident_lap} · {row.retirement_reason||"Retired"}</div>:null}
                    {!row.retired&&Array.isArray(row.damaged_components)&&row.damaged_components.length?<div
                      title={`${row.damaged_components.map((component)=>String(component).replaceAll("_"," ")).join(", ")} · estimated +${Number(row.damage_pace_loss_s_per_lap||0).toFixed(2)}s/lap`}
                      className={"mt-0.5 text-[9px] font-semibold "+(
                        row.damage_severity==="critical"?"text-red-300":
                        row.damage_severity==="major"?"text-orange-300":
                        row.damage_severity==="moderate"?"text-amber-300":
                        "text-yellow-200/80"
                      )}
                    >
                      DMG · {String(row.damage_severity||"minor").toUpperCase()} · +{Number(row.damage_pace_loss_s_per_lap||0).toFixed(2)}s/lap
                    </div>:null}
                  </td>

                  {liveTimingMode==="overall"&&<>
                    <td className="px-2 py-1.5 text-right">P{row.grid_position??"—"}</td>
                    <td className={"px-2 py-1.5 text-center font-semibold "+(gridGain>0?"text-emerald-400":gridGain<0?"text-rose-400":"text-slate-500")}>{positionDelta(gridGain)}</td>
                    <td className={"px-2 py-1.5 text-center font-semibold "+(lapGain>0?"text-emerald-400":lapGain<0?"text-rose-400":"text-slate-500")}>{positionDelta(lapGain)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{row.retired?"—":index===0?"LEADER":formatInterval(row.interval_ms)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-400">{row.retired?"DNF":index===0?"—":formatLiveRaceLeaderGap(row)}</td>
                    <td className={"px-2 py-1.5 text-right font-mono "+lapDeltaTone(row.last_lap_delta_ms)}>{signedLapDelta(row.last_lap_delta_ms)}</td>
                    <td className="px-2 py-1.5 text-center"><TyreCompoundBadge compound={compound} compact/></td>
                    <td className="px-2 py-1.5 text-right">{formatTyreAge(row.tyre?.age_laps)}L</td>
                    <td className="px-2 py-1.5 text-right"><span className={"rounded px-1.5 py-0.5 "+conditionTone(row.tyre?.condition)}>{Number.isFinite(Number(row.tyre?.condition))?Number(row.tyre.condition).toFixed(0)+"%":"—"}</span></td>
                    <td className="px-2 py-1.5 text-right">{row.pit_count??0}</td>
                    <td className="px-2 py-1.5 text-center"><span className={"rounded px-1.5 py-0.5 text-[9px] font-semibold "+paceTone(row.current_pace)}>{paceLabel(row.current_pace)}</span></td>
                  </>}
                  {liveTimingMode==="timing"&&<>
                    <td className={"px-2 py-2 text-center font-semibold "+(lapGain>0?"text-emerald-400":lapGain<0?"text-rose-400":"text-slate-600")}>{positionDelta(lapGain)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{row.retired?"—":index===0?"LEADER":formatInterval(row.interval_ms)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-400">{row.retired?(row.retirement_reason||"DNF"):index===0?"—":formatLiveRaceLeaderGap(row)}</td>
                    <td className={"px-2 py-1.5 text-right font-mono "+(s1Fast?"text-fuchsia-300":"text-slate-300")}>{formatLapTime(row.sector_1_ms)}</td>
                    <td className={"px-2 py-1.5 text-right font-mono "+(s2Fast?"text-fuchsia-300":"text-slate-300")}>{formatLapTime(row.sector_2_ms)}</td>
                    <td className={"px-2 py-1.5 text-right font-mono "+(s3Fast?"text-fuchsia-300":"text-slate-300")}>{formatLapTime(row.sector_3_ms)}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{formatLapTime(row.last_lap_ms)}</td>
                    <td className={"px-2 py-1.5 text-right font-mono font-semibold "+lapDeltaTone(row.last_lap_delta_ms)}>{signedLapDelta(row.last_lap_delta_ms)}</td>
                    <td className="px-2 py-1.5 text-right font-mono text-emerald-300">{formatLapTime(row.best_lap_ms)}</td>
                  </>}

                  {liveTimingMode==="tyres"&&<>
                    <td className="px-2 py-1.5 text-center">
                      <span className={"inline-flex min-w-12 items-center justify-center rounded-full px-2 py-1 text-[10px] font-bold "+tyreTone(compound)}>
                        <TyreCompoundBadge compound={compound} compact/>
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right">{formatTyreAge(row.tyre?.age_laps)}L</td>
                    <td className="px-2 py-1.5 text-right">
                      <span className={"rounded px-1.5 py-1 font-semibold "+conditionTone(row.tyre?.condition)}>
                        {Number.isFinite(Number(row.tyre?.condition))?Number(row.tyre.condition).toFixed(0)+"%":"—"}
                      </span>
                    </td>
                    <td className={"px-2 py-1.5 text-right font-semibold "+temperatureTone(row.tyre?.temperature_c)}>
                      {Number.isFinite(Number(row.tyre?.temperature_c))?Number(row.tyre.temperature_c).toFixed(0)+"°":"—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">{row.pit_count??0}</td>
                    <td className="px-2 py-1.5 text-right font-mono">{formatLapTime(row.last_lap_ms)}</td>
                  </>}

                  {liveTimingMode==="strategy"&&<>
                    <td className="px-2 py-1.5 text-center">
                      <span className={"rounded px-2 py-1 text-[10px] font-semibold "+paceTone(row.current_pace)}>{paceLabel(row.current_pace)}</span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-white/5 px-2 py-1">{pitWindowLabel(row.pit_window)}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {!row.retired&&Number.isFinite(Number(row.pit_rejoin_position))
                        ?<>
                          <div className="font-semibold text-sky-300">P{row.pit_rejoin_position}</div>
                          {Number.isFinite(rejoinBest)&&Number.isFinite(rejoinWorst)
                            ?<div className="text-[9px] text-slate-500">P{rejoinBest}–P{rejoinWorst}</div>
                            :null}
                        </>
                        :"—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {!row.retired&&Number.isFinite(Number(row.pit_rejoin_traffic_count))
                        ?<><div>{row.pit_rejoin_traffic_count}</div><div className="text-[9px] text-slate-500">cars ±3.5s</div></>
                        :"—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {!row.retired&&Number.isFinite(Number(row.projected_finish_position))
                        ?<>
                          <div className="font-semibold">P{row.projected_finish_position}</div>
                          {Number.isFinite(projectionBest)&&Number.isFinite(projectionWorst)
                            ?<div className="text-[9px] text-slate-500">P{projectionBest}–P{projectionWorst}</div>
                            :null}
                        </>
                        :"—"}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {!row.retired&&Number.isFinite(Number(row.projection_confidence_pct))
                        ?Number(row.projection_confidence_pct).toFixed(0)+"%"
                        :"—"}
                    </td>
                  </>}
                </tr>;
              })}
              {!liveRows.length?<tr><td colSpan={liveTimingMode==="timing"?11:8} className="px-4 py-6 text-center text-slate-500">Race timing will populate after the first completed lap.</td></tr>:null}
            </tbody>
          </table>
        </div>


      </div>
    )}
  </>;
}
