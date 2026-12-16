// src/pages/raceWeekend/RaceGridPanel.jsx
// Starting grid.
import React from "react";
import { tyresForTeam } from "../../engine/RaceStrategyEngine.js";
import { TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import { driverName, teamName, tyreName, formatLapTime, TyreCompoundBadge, tyreTone, QualifyingTable } from "./format.jsx";

export default function RaceGridPanel({
  activeWindow,
  busy,
  continueRaceWeekend,
  dnqRows,
  driverStandingById,
  drivers,
  gs,
  perform,
  playerTeamId,
  raceStrategy,
  raceViewModel,
  startLiveRace,
  startingGridRows,
  teams,
  weekend,
}){
  return <>
    <div className={(activeWindow==="grid"?"":"hidden ")+"rounded-xl border border-white/10 bg-[#11161f] p-3 shadow-xl"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Starting Grid</h3>
          <p className="text-sm text-slate-400 mt-1">{startingGridRows.length} starters · {dnqRows.length} DNQ/DNPQ.</p>
          {weekend.phase==="grid_ready"&&<div className="mt-1 text-xs text-slate-500">Race day: {weekend.raceDate}</div>}
        </div>
        <div>
          {weekend.phase==="grid_ready"?(
            <button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={continueRaceWeekend}>
              {busy?"Advancing…":"Advance to Race Day"}
            </button>
          ):!raceViewModel?(
            <button disabled={busy} className="rounded-lg bg-slate-100 text-slate-950 px-4 py-2 text-sm font-semibold disabled:opacity-50" onClick={()=>perform(startLiveRace)}>
              {busy?"Preparing…":"Start Race"}
            </button>
          ):null}
        </div>
      </div>
      <div className="mt-2 max-h-[58vh] overflow-auto border rounded-xl">
        <table className="min-w-full text-xs">
          <thead className="sticky top-0 z-10 bg-[#171d27]">
            <tr>
              <th className="px-2 py-1.5 text-right">Grid</th>
              <th className="px-2 py-1.5 text-right">Qual</th>
              <th className="px-3 py-2 text-left">Driver</th>
              <th className="px-3 py-2 text-left">Team</th>
              <th className="px-2 py-1 text-center">Start tyre</th>
              <th className="px-2 py-1 text-right">Best time</th>
              <th className="px-2 py-1 text-right">Champ.</th>
              <th className="px-2 py-1 text-right">Penalty</th>
            </tr>
          </thead>
          <tbody>
            {startingGridRows.map((row)=>{
              const selection=raceStrategy?.selections?.[String(row.driver_id)]||null;
              const compound=selection?.start_tyre_id
                ?tyreName(tyresForTeam(gs,String(row.team_id||"")),selection.start_tyre_id)
                :"—";
              const mine=String(row.team_id||"")===playerTeamId;
              return <tr className={"border-t border-white/5 "+(mine?"bg-amber-500/[0.10]":"")} key={row.driver_id}>
                <td className="px-2 py-1 text-right font-semibold">{row.pit_lane_start?<span className="rounded bg-rose-500/15 px-1 text-[9px] font-bold text-rose-300" title="Broke parc fermé: starts from the pit lane">PIT</span>:<>P{row.grid}</>}</td>
                <td className="px-2 py-1 text-right">P{row.qualifying_position??row.grid}</td>
                <td className="px-2 py-1 font-medium">{mine?<span className="mr-1 text-amber-300">●</span>:null}{driverName(drivers,row.driver_id)}</td>
                <td className="px-2 py-1">
                  <div className="flex items-center gap-1.5">
                    <TeamLogo teamId={String(row.team_id||"")} name={teamName(teams,row.team_id)} size="h-5 w-5" className="p-0.5"/>
                    <span>{teamName(teams,row.team_id)}</span>
                  </div>
                </td>
                <td className="px-2 py-1 text-center"><span className={"inline-flex min-w-12 items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold "+tyreTone(compound)}><TyreCompoundBadge compound={compound} compact/></span></td>
                <td className="px-2 py-1 text-right font-mono">{formatLapTime(row.best_time_ms)}</td>
                <td className="px-2 py-1 text-right">{(()=>{const standing=driverStandingById.get(String(row.driver_id));return standing?<><span>P{standing.position}</span><span className="ml-1 text-[9px] text-slate-500">{standing.points}p</span></>:"—";})()}</td>
                <td className="px-2 py-1 text-right">{row.pit_lane_start?<span className="text-rose-300">Parc fermé</span>:Number(row.penalty_places||0)>0?"+"+row.penalty_places:"—"}</td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>

      {dnqRows.length>0&&(
        <div className="mt-4">
          <h4 className="text-sm font-medium mb-2">Did not qualify</h4>
          <QualifyingTable rows={dnqRows} drivers={drivers} teams={teams} overall/>
        </div>
      )}

    </div>
  </>;
}
