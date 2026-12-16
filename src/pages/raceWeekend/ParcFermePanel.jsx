// src/pages/raceWeekend/ParcFermePanel.jsx
// Parc fermé (2003 on): the setup trim chosen before qualifying, sealed for
// the race. After qualifying a different race trim means a pit-lane start.
import React from "react";
import { Lock, LockOpen } from "lucide-react";
import { SETUP_TRIMS, PARC_FERME_FIRST_YEAR, parcFermeApplies, parcFermeStatus } from "../../domain/parcFerme.js";
import { driverName } from "./format.jsx";

const TRIM_ORDER=["qualifying","balanced","race"];
const signed=(value)=>(value>0?"+":"")+value.toFixed(1);

export default function ParcFermePanel({busy,drivers,gs,mode,playerEntrants,setSetupTrim,weekend}){
  const year=Number(weekend?.year??gs?.activeYear);
  if(!parcFermeApplies(year)){
    if(mode!=="post")return null;
    return <div className="rounded-lg border border-white/10 bg-[#11161f] px-3 py-2 text-xs text-slate-400">
      <LockOpen className="mr-1.5 inline h-3.5 w-3.5 text-emerald-300"/>
      No parc fermé in {year}: the cars are re-set for the race after qualifying. Parc fermé arrives in {PARC_FERME_FIRST_YEAR}.
    </div>;
  }
  if(!playerEntrants.length)return null;
  const statuses=playerEntrants.map((entry)=>({entry,status:parcFermeStatus(gs,entry.driver_id)}));
  if(mode==="pre"&&!statuses.some(({status})=>status.open))return null;
  return <div className="rounded-xl border border-white/10 bg-[#11161f] p-4 shadow-xl">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <div className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Parc fermé</div>
        <h3 className="mt-0.5 font-semibold">{mode==="pre"?"Setup trim for qualifying and the race":"Setup sealed since qualifying"}</h3>
        <p className="mt-1 max-w-3xl text-xs text-slate-400">
          {mode==="pre"
            ?"The car is sealed when qualifying starts: the trim you run in qualifying is the trim you race with. Choose it before the session."
            :"Changing the trim now breaks parc fermé: the car starts from the pit lane, behind every car on the grid. Going back to the qualifying trim restores the grid slot."}
        </p>
      </div>
    </div>
    <div className="mt-3 grid gap-2 lg:grid-cols-2">
      {statuses.map(({entry,status})=>{
        const current=mode==="pre"?status.qualifying_trim:status.race_trim;
        const editable=mode==="pre"?status.open:status.can_break;
        return <div key={entry.driver_id} className="rounded-lg border border-white/10 bg-[#171d27] p-2.5">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-semibold">{driverName(drivers,entry.driver_id)}</span>
            {mode==="post"&&(status.pit_lane_start
              ?<span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-300">Pit lane start</span>
              :<span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wide text-slate-500"><Lock className="h-3 w-3"/>Sealed: {SETUP_TRIMS[status.qualifying_trim].label}</span>)}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-1">
            {TRIM_ORDER.map((id)=>{
              const trim=SETUP_TRIMS[id];
              const active=current===id;
              const breaks=mode==="post"&&id!==status.qualifying_trim;
              return <button
                type="button"
                key={id}
                disabled={busy||!editable}
                onClick={()=>!active&&setSetupTrim(entry.driver_id,id)}
                title={trim.hint+(breaks?" Breaks parc fermé: pit-lane start.":"")}
                className={"rounded-md border px-2 py-1.5 text-left text-[11px] transition disabled:cursor-not-allowed "+(active
                  ?(breaks?"border-rose-300/50 bg-rose-500/15 text-rose-100":"border-sky-300/50 bg-sky-400/15 text-sky-100")
                  :"border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] disabled:opacity-50")}
              >
                <div className="font-semibold">{trim.label}</div>
                <div className="mt-0.5 text-[10px] text-slate-400">Qual {signed(trim.qualifying)} · Race {signed(trim.race)}</div>
                {breaks&&<div className="mt-0.5 text-[10px] text-rose-300">Pit-lane start</div>}
              </button>;
            })}
          </div>
        </div>;
      })}
    </div>
    <div className="mt-2 text-[10px] text-slate-500">Values are car rating points (about 0.08 s a lap each). Rival teams run a balanced trim.</div>
  </div>;
}
