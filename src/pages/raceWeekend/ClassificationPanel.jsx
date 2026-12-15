// src/pages/raceWeekend/ClassificationPanel.jsx
// Final classification and weekend results.
import React from "react";
import { tyresForTeam } from "../../engine/RaceStrategyEngine.js";
import { DriverPortrait, TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import { collectionRows, driverObject, driverName, teamName, tyreName, formatLapTime, formatRaceTime, formatOfficialRaceGap, positionDelta, strategyReasonLabel, paceLabel, TyreCompoundIcon } from "./format.jsx";

export default function ClassificationPanel({
  activeWindow,
  advanceSession,
  busy,
  constructorStandingById,
  constructorStandings,
  driverStandingById,
  driverStandings,
  drivers,
  gs,
  lastResult,
  navigate,
  playerTeamId,
  raceStrategy,
  startingGridRows,
  teams,
  weekend,
}){
  return <>
    {activeWindow==="classification"&&["results","completed"].includes(String(weekend.phase))&&(
      <div className="rounded-xl border border-white/10 bg-[#11161f] shadow-xl overflow-hidden">
        {(()=>{
          const rows=Array.isArray(lastResult?.classification)?lastResult.classification:[];
          const gridByDriver=new Map(collectionRows(lastResult?.startingGrid??startingGridRows).map((row,index)=>[
            String(row?.driver_id??""),
            Number(row?.grid??index+1),
          ]));
          const winner=rows[0]||null;
          const podium=[rows[1],rows[0],rows[2]].filter(Boolean);
          const fastest=rows.find((row)=>row?.fastest_lap)||rows
            .filter((row)=>Number.isFinite(Number(row?.best_lap_ms))&&Number(row.best_lap_ms)>0)
            .slice().sort((a,b)=>Number(a.best_lap_ms)-Number(b.best_lap_ms))[0]||null;
          const retirements=rows.filter((row)=>row?.retired||String(row?.status).toUpperCase()==="DNF").length;
          const weatherState=String(lastResult?.weather?.state||raceStrategy?.weather_snapshot?.state||"—").replaceAll("_"," ");

          const racePointsByDriver=new Map(rows.map((row)=>[
            String(row?.driver_id??""),
            Number(row?.points||0),
          ]));
          const racePointsByTeam=new Map();
          for(const row of rows){
            const tid=String(row?.team_id??"");
            if(!tid)continue;
            racePointsByTeam.set(tid,(racePointsByTeam.get(tid)||0)+Number(row?.points||0));
          }
          const preDriverStandings=(driverStandings||[])
            .map((standing)=>({
              ...standing,
              points:Math.max(0,Number(standing?.points||0)-Number(racePointsByDriver.get(String(standing?.driver_id??""))||0)),
            }))
            .sort((a,b)=>Number(b.points)-Number(a.points)||String(a.name||"").localeCompare(String(b.name||"")))
            .map((standing,index)=>({...standing,position:index+1}));
          const preDriverById=new Map(preDriverStandings.map((standing)=>[String(standing?.driver_id??""),standing]));

          const preTeamStandings=(constructorStandings||[])
            .map((standing)=>({
              ...standing,
              points:Math.max(0,Number(standing?.points||0)-Number(racePointsByTeam.get(String(standing?.team_id??standing?.constructor_id??""))||0)),
            }))
            .sort((a,b)=>Number(b.points)-Number(a.points)||String(a.team_name||"").localeCompare(String(b.team_name||"")))
            .map((standing,index)=>({...standing,position:index+1}));
          const preTeamById=new Map(preTeamStandings.map((standing)=>[
            String(standing?.team_id??standing?.constructor_id??""),
            standing,
          ]));
          const playerResultRows=rows.filter((row)=>String(row?.team_id??"")===playerTeamId);
          const prePlayerTeam=preTeamById.get(playerTeamId);
          const postPlayerTeam=constructorStandingById.get(playerTeamId);

          return <>
            <div className="p-5 border-b border-white/10">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="text-xs uppercase tracking-[0.18em] text-slate-500">Official Classification</div>
                  <h3 className="mt-1 text-2xl font-semibold">{lastResult?.name||weekend.gp_name}</h3>
                  <div className="mt-1 text-sm text-slate-400">Round {lastResult?.round??weekend.round} · {lastResult?.dateISO||weekend.raceDate}</div>
                </div>
                <div className="text-right">
                  <div className="text-xs uppercase tracking-wide text-slate-500">Winner</div>
                  <div className="text-lg font-bold">{winner?driverName(drivers,winner.driver_id):"—"}</div>
                  <div className="text-xs text-slate-400">{winner?teamName(teams,winner.team_id):"—"}</div>
                </div>
              </div>

              {podium.length>0&&<div className="mt-5 grid items-end gap-3 md:grid-cols-3">
                {podium.map((row)=>{
                  const pos=Number(row?.position)||rows.findIndex((r)=>r===row)+1;
                  const isWinner=pos===1;
                  const gap=isWinner
                    ?formatRaceTime(row?.total_time_ms)
                    :row?.retired
                      ?(row?.retirement_reason||row?.status||"DNF")
                      :formatOfficialRaceGap(row);
                  return <div key={row.driver_id||pos} className={"relative rounded-xl border p-4 text-center "+(isWinner?"md:min-h-[205px] border-amber-400/40 bg-amber-400/[0.08]":"md:min-h-[175px] border-white/10 bg-[#171d27]")}>
                    <div className={"mx-auto mb-2 flex items-center justify-center rounded-full font-black "+(isWinner?"h-9 w-9 bg-amber-300 text-slate-950":"h-8 w-8 bg-white/10 text-slate-100")}>P{pos}</div>
                    <DriverPortrait driver={driverObject(drivers,row.driver_id)||{display_name:driverName(drivers,row.driver_id)}} size={isWinner?"h-20 w-20":"h-16 w-16"} className="mx-auto ring-white/15"/>
                    <div className="mt-2 font-bold">{driverName(drivers,row.driver_id)}</div>
                    <div className="mt-1 flex items-center justify-center gap-1.5 text-xs text-slate-400">
                      <TeamLogo teamId={String(row.team_id||"")} name={teamName(teams,row.team_id)} size="h-5 w-5" className="p-0.5"/>
                      <span>{teamName(teams,row.team_id)}</span>
                    </div>
                    <div className={"mt-2 font-mono text-sm "+(isWinner?"text-amber-200":"text-slate-300")}>{gap}</div>
                  </div>;
                })}
              </div>}

              <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-2">
                <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">Race Time</div>
                  <div className="mt-1 font-semibold font-mono">{formatRaceTime(winner?.total_time_ms)}</div>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">Fastest Lap</div>
                  <div className="mt-1 font-semibold font-mono">{formatLapTime(fastest?.best_lap_ms)}</div>
                  <div className="text-[11px] text-slate-500">{fastest?driverName(drivers,fastest.driver_id):"—"}</div>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">Retirements</div>
                  <div className="mt-1 font-semibold">{retirements} / {rows.length}</div>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/[0.04] p-3">
                  <div className="text-[11px] uppercase tracking-wide text-slate-500">Conditions</div>
                  <div className="mt-1 font-semibold">{weatherState}</div>
                  <div className="text-[11px] text-slate-500">{Number(lastResult?.weather?.avg_temp_c||0)>0?Number(lastResult.weather.avg_temp_c).toFixed(0)+"°C air":"Race weather"}</div>
                </div>
              </div>
            </div>

            {playerResultRows.length>0&&<div className="border-b border-white/10 bg-[#0c1118] p-5">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <div className="text-xs uppercase tracking-[0.18em] text-amber-300/80">Team Strategy Review</div>
                  <h4 className="mt-1 text-lg font-semibold">Race debrief</h4>
                  <p className="mt-1 text-xs text-slate-500">Tyre stints, pit loss, strategic triggers and championship impact for your cars.</p>
                </div>
                <div className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-right text-xs">
                  <div className="uppercase tracking-wide text-slate-500">Constructors</div>
                  <div className="mt-1 font-bold text-slate-100">
                    {prePlayerTeam&&postPlayerTeam
                      ?<>P{prePlayerTeam.position} <span className="text-slate-600">→</span> P{postPlayerTeam.position}</>
                      :"—"}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {postPlayerTeam
                      ?String(prePlayerTeam?.points??Math.max(0,Number(postPlayerTeam.points||0)-Number(racePointsByTeam.get(playerTeamId)||0)))+" → "+String(postPlayerTeam.points)+" pts"
                      :"No championship data"}
                  </div>
                </div>
              </div>

              <div className="mt-4 grid gap-4 xl:grid-cols-2">
                {playerResultRows.map((row)=>{
                  const did=String(row?.driver_id??"");
                  const tid=String(row?.team_id??"");
                  const finish=Number(row?.position)||rows.findIndex((item)=>item===row)+1;
                  const grid=Number(gridByDriver.get(did)||finish);
                  const places=grid-finish;
                  const preStanding=preDriverById.get(did);
                  const postStanding=driverStandingById.get(did);
                  const champMove=preStanding&&postStanding?Number(preStanding.position)-Number(postStanding.position):0;
                  const stints=Array.isArray(row?.stints)?row.stints:[];
                  const stops=Array.isArray(row?.pit_stops)?row.pit_stops:[];
                  const decisions=Array.isArray(row?.strategy_summary?.strategy_decisions)
                    ?row.strategy_summary.strategy_decisions
                    :[];
                  const totalPitLoss=stops.reduce((sum,stop)=>sum+Number(stop?.total_loss_s||0),0);
                  const tyreOptions=tyresForTeam(gs,tid);
                  const retired=Boolean(row?.retired)||String(row?.status||"").toUpperCase()==="DNF";
                  return <div key={did} className="rounded-xl border border-white/10 bg-[#141a23] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <DriverPortrait driver={driverObject(drivers,did)||{display_name:driverName(drivers,did)}} size="h-12 w-12" className="ring-amber-300/25"/>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="h-3 w-1 rounded-full bg-amber-300"/>
                            <div className="truncate font-bold text-slate-100">{driverName(drivers,did)}</div>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            Grid P{grid} → {retired?("DNF · L"+String(row?.incident_lap??row?.laps_completed??"—")):("P"+finish)} · {places>0?("+"+places+" places"):places<0?(String(places)+" places"):"no position change"}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] uppercase tracking-wide text-slate-500">Championship</div>
                        <div className="font-bold">
                          {preStanding&&postStanding
                            ?<>P{preStanding.position} <span className="text-slate-600">→</span> P{postStanding.position}</>
                            :"—"}
                        </div>
                        <div className={"text-[10px] font-semibold "+(champMove>0?"text-emerald-300":champMove<0?"text-rose-300":"text-slate-500")}>
                          {postStanding
                            ?String(preStanding?.points??Math.max(0,Number(postStanding.points||0)-Number(row?.points||0)))+" → "+String(postStanding.points)+" pts"+(champMove?(" · "+positionDelta(champMove)):"")
                            :"No standings data"}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="text-[10px] uppercase tracking-wide text-slate-500">Tyre stints</div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {stints.length?stints.map((stint,stintIndex)=>{
                          const compound=stint?.compound||tyreName(tyreOptions,stint?.tyre_id);
                          const start=Number(stint?.start_lap)||1;
                          const end=Number(stint?.end_lap)||start;
                          return <div key={stintIndex} className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5 py-2">
                            <TyreCompoundIcon compound={compound} size={26}/>
                            <div>
                              <div className="text-xs font-semibold">{compound}</div>
                              <div className="text-[10px] text-slate-500">L{start}–{end} · {Math.max(0,end-start+1)} laps</div>
                            </div>
                          </div>;
                        }):<div className="text-xs text-slate-600">No stint data.</div>}
                      </div>
                    </div>

                    <div className="mt-4 grid gap-2 sm:grid-cols-4">
                      <div className="rounded-lg bg-white/[0.04] p-2">
                        <div className="text-[9px] uppercase text-slate-500">Pit stops</div>
                        <div className="mt-1 font-bold">{stops.length}</div>
                      </div>
                      <div className="rounded-lg bg-white/[0.04] p-2">
                        <div className="text-[9px] uppercase text-slate-500">Pit loss</div>
                        <div className="mt-1 font-bold">{stops.length?totalPitLoss.toFixed(1)+"s":"—"}</div>
                      </div>
                      <div className="rounded-lg bg-white/[0.04] p-2">
                        <div className="text-[9px] uppercase text-slate-500">Pace</div>
                        <div className="mt-1 text-xs font-bold">{paceLabel(row?.strategy_summary?.starting_pace_mode)} → {paceLabel(row?.strategy_summary?.pace_mode)}</div>
                      </div>
                      <div className="rounded-lg bg-white/[0.04] p-2">
                        <div className="text-[9px] uppercase text-slate-500">Lowest tyre</div>
                        <div className="mt-1 font-bold">{Number.isFinite(Number(row?.strategy_summary?.lowest_tyre_condition))?Number(row.strategy_summary.lowest_tyre_condition).toFixed(0)+"%":"—"}</div>
                      </div>
                    </div>

                    {stops.length>0&&<div className="mt-4">
                      <div className="text-[10px] uppercase tracking-wide text-slate-500">Pit stop review</div>
                      <div className="mt-2 grid gap-1.5">
                        {stops.map((stop,stopIndex)=>{
                          const nextCompound=tyreName(tyreOptions,stop?.tyre_to);
                          return <div key={stopIndex} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-white/10 bg-black/15 px-2.5 py-2 text-xs">
                            <span className="font-mono font-bold text-slate-200">L{stop?.lap??"—"}</span>
                            <TyreCompoundIcon compound={nextCompound} size={20}/>
                            <span className="font-semibold">{strategyReasonLabel(stop?.reason)}</span>
                            <span className="text-slate-500">→ {nextCompound}</span>
                            <span className="ml-auto font-mono text-amber-200">{Number(stop?.total_loss_s||0).toFixed(1)}s</span>
                          </div>;
                        })}
                      </div>
                    </div>}

                    <div className="mt-4">
                      <div className="text-[10px] uppercase tracking-wide text-slate-500">Strategic decisions</div>
                      {decisions.length?<div className="mt-2 grid gap-1.5">
                        {decisions.slice(0,5).map((decision,index)=>(
                          <div key={index} className="flex flex-wrap gap-x-2 rounded-lg bg-white/[0.035] px-2.5 py-2 text-[11px]">
                            <span className="font-mono text-slate-400">L{decision?.lap??"—"}</span>
                            <span className="font-semibold text-slate-200">{strategyReasonLabel(decision?.reason)}</span>
                            {Number.isFinite(Number(decision?.tyre_condition))?<span className="text-slate-500">tyre {Number(decision.tyre_condition).toFixed(0)}%</span>:null}
                            {Number.isFinite(Number(decision?.estimated_pit_loss_s))?<span className="text-slate-500">est. pit {Number(decision.estimated_pit_loss_s).toFixed(1)}s</span>:null}
                          </div>
                        ))}
                        {decisions.length>5?<div className="text-[10px] text-slate-600">+{decisions.length-5} more decision{decisions.length-5===1?"":"s"} recorded</div>:null}
                      </div>:<div className="mt-2 text-xs text-slate-600">No strategic pit trigger was recorded.</div>}
                    </div>
                  </div>;
                })}
              </div>
            </div>}

            <div className="overflow-x-auto">
              <table className="min-w-[1320px] w-full text-sm">
                <thead className="bg-[#171d27] text-slate-400 uppercase tracking-wide text-[11px]">
                  <tr>
                    <th className="px-2 py-1.5 text-right">Pos</th>
                    <th className="px-2 py-2 text-center">±</th>
                    <th className="px-3 py-2 text-left">Driver</th>
                    <th className="px-3 py-2 text-left">Team</th>
                    <th className="px-3 py-2 text-left">Status</th>
                    <th className="px-2 py-1.5 text-right">Stops</th>
                    <th className="px-2 py-1.5 text-right">Best Lap</th>
                    <th className="px-2 py-1.5 text-right">Time / Gap</th>
                    <th className="px-2 py-1.5 text-right">Race Pts</th>
                    <th className="px-2 py-1.5 text-right">Championship</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row,index)=>{
                    const did=String(row?.driver_id??"");
                    const tid=String(row?.team_id??"");
                    const finish=Number(row?.position??index+1);
                    const grid=Number(gridByDriver.get(did)||finish);
                    const delta=grid-finish;
                    const status=String(row?.status||(row?.retired?"DNF":"Finished"));
                    const gap=index===0
                      ?formatRaceTime(row?.total_time_ms)
                      :row?.retired
                        ?(row?.retirement_reason||status)+(row?.incident_lap?" · L"+row.incident_lap:"")
                        :formatOfficialRaceGap(row);
                    const standing=driverStandingById.get(did);
                    const teamStanding=constructorStandingById.get(tid);
                    const resultRowTone=row?.retired||String(status).toUpperCase()==="DNF"
                      ?"bg-red-950/55 text-red-100"
                      :tid===playerTeamId
                        ?"bg-white/[0.06]"
                        :"hover:bg-white/[0.025]";
                    return <tr key={did||index} className={"border-t border-white/5 "+resultRowTone}>
                      <td className="px-3 py-3 text-right text-base font-bold">P{finish}</td>
                      <td className={"px-2 py-1.5 text-center font-semibold "+(delta>0?"text-emerald-400":delta<0?"text-rose-400":"text-slate-600")}>{positionDelta(delta)}</td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-100">{driverName(drivers,did)}</div>
                        <div className="text-[11px] text-slate-500">Grid P{grid}{row?.fastest_lap?" · Fastest lap":""}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2">
                          <TeamLogo teamId={tid} name={teamName(teams,tid)} size="h-7 w-7" className="p-0.5"/>
                          <div>
                            <div className="font-medium">{teamName(teams,tid)}</div>
                            <div className="text-[11px] text-slate-500">{teamStanding?"Constructors P"+teamStanding.position+" · "+teamStanding.points+" pts":"—"}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={"rounded px-2 py-1 text-xs "+(row?.retired?"bg-red-500/20 text-red-200":"bg-emerald-500/15 text-emerald-300")}>{status}</span>
                        {Number.isFinite(Number(row?.laps_completed))&&<div className="mt-1 text-[11px] text-slate-500">{row.laps_completed}/{row.race_laps??row.laps_completed} laps</div>}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <div className="font-semibold">{row?.strategy_summary?.pit_count??row?.pit_stops?.length??0}</div>
                        <div className="text-[11px] text-slate-500">{row?.strategy_summary?.pit_laps?.length?"L"+row.strategy_summary.pit_laps.join(", "):"—"}</div>
                      </td>
                      <td className={"px-3 py-3 text-right font-mono "+(row?.fastest_lap?"text-fuchsia-300 font-semibold":"")}>{formatLapTime(row?.best_lap_ms)}</td>
                      <td className="px-3 py-3 text-right font-mono">{gap}</td>
                      <td className="px-3 py-3 text-right font-bold">{row?.points??0}</td>
                      <td className="px-3 py-3 text-right">
                        {(()=>{
                          const before=preDriverById.get(did);
                          const move=before&&standing?Number(before.position)-Number(standing.position):0;
                          return <>
                            <div className="font-bold">{standing?"P"+standing.position:"—"}</div>
                            <div className="text-[11px] text-slate-500">
                              {standing
                                ?(before?("P"+before.position+" → "):"")+standing.points+" pts"
                                :"—"}
                            </div>
                            {move?<div className={"text-[10px] font-semibold "+(move>0?"text-emerald-300":"text-rose-300")}>{positionDelta(move)}</div>:null}
                          </>;
                        })()}
                      </td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>

            <div className="p-4 border-t border-white/10 flex flex-wrap gap-2">
              <button className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm hover:bg-white/10" onClick={()=>navigate("/Results")}>Open Full Results</button>
              {weekend.phase==="results"
                ?<button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={advanceSession}>
                  {busy?"Advancing…":"Continue after Grand Prix"}
                </button>
                :<button className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold" onClick={()=>navigate("/Home")}>Return Home</button>}
            </div>
          </>;
        })()}
      </div>
    )}
  </>;
}
