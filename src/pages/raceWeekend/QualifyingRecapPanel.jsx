// src/pages/raceWeekend/QualifyingRecapPanel.jsx
// Qualifying recap shown during the race phases.
import React from "react";

import { QualifyingTable } from "./format.jsx";

export default function QualifyingRecapPanel({
  activeWindow,
  classification,
  confirmedEntrants,
  drivers,
  playerTeamId,
  qualifyingCutoff,
  startingGridRows,
  teams,
}){
  return <>
    <div className={(activeWindow==="qualifying"?"":"hidden ")+"rounded-xl border border-white/10 bg-[#11161f] p-3 shadow-xl"}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Overall Qualifying Classification</h3>
          <p className="text-sm text-slate-400 mt-1">
            Best qualifying times are final. {startingGridRows.length} cars qualified from {confirmedEntrants.length} entries.
          </p>
        </div>
        <span className="text-xs text-slate-500">Grid limit: {Number.isFinite(qualifyingCutoff)?qualifyingCutoff:"—"}</span>
      </div>
      <div className="mt-4">
        <QualifyingTable rows={classification} drivers={drivers} teams={teams} playerTeamId={playerTeamId} overall cutoff={qualifyingCutoff}/>
      </div>
    </div>
  </>;
}
