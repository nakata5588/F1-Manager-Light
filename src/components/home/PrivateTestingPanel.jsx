// src/components/home/PrivateTestingPanel.jsx
// Private testing between Grands Prix (domain/privateTesting.js): pick a
// circuit, a programme, the days and the driver; see the cost, the season's
// limits and what earlier tests taught the team.
import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { useGame } from "@/state/GameStore";
import { writeRollingAutosave } from "@/state/storePersistence.js";
import {
  MAX_TEST_DAYS_PER_GAP,
  TEST_PROGRAMMES,
  gpTrackId,
  nextGrandPrixIndex,
  privateTestAvailability,
  privateTestingState,
  runPrivateTest,
  testDriverOptions,
  trackTestKnowledge,
} from "@/domain/privateTesting.js";

const money=(value)=>"$"+Math.round(Number(value)||0).toLocaleString("en-US");
const AREA_LABELS={aero:"Aero",chassis:"Chassis",reliability:"Reliability",cooling:"Cooling",powertrain:"Powertrain",hybrid:"Hybrid"};

export default function PrivateTestingPanel(){
  const gs=useGame((s)=>s.gameState);
  const setGameState=useGame((s)=>s.setGameState);
  const pushToast=useGame((s)=>s.pushToast);
  const calendar=Array.isArray(gs?.calendar)?gs.calendar:[];
  const nextIndex=nextGrandPrixIndex(gs);
  const circuits=useMemo(()=>{
    const seen=new Set();
    const rows=[];
    calendar.forEach((gp,index)=>{
      if(nextIndex<0||index<nextIndex)return;
      const trackId=gpTrackId(gp);
      if(!trackId||seen.has(trackId))return;
      seen.add(trackId);
      rows.push({trackId,name:String(gp?.gp_name||gp?.name||trackId),next:index===nextIndex});
    });
    return rows;
  },[calendar,nextIndex]);
  const drivers=useMemo(()=>testDriverOptions(gs),[gs]);
  const [trackId,setTrackId]=useState("");
  const [programmeId,setProgrammeId]=useState("setup");
  const [days,setDays]=useState(1);
  const [driverId,setDriverId]=useState("");
  const [lastReport,setLastReport]=useState(null);

  if(!gs?.team)return null;
  const selectedTrack=trackId||circuits[0]?.trackId||"";
  const selectedDriver=driverId||drivers[0]?.driver_id||"";
  const availability=privateTestAvailability(gs,{days,programmeId});
  const ledger=privateTestingState(gs);
  const programme=TEST_PROGRAMMES[programmeId];
  const knownTracks=Object.keys(ledger.track_knowledge)
    .map((id)=>({id,level:trackTestKnowledge(gs,id),name:circuits.find((row)=>row.trackId===id)?.name||id}))
    .filter((row)=>row.level>0)
    .sort((a,b)=>b.level-a.level)
    .slice(0,6);
  const recent=ledger.history.slice(-3).reverse();

  const run=()=>{
    const result=runPrivateTest(gs,{trackId:selectedTrack,programmeId,days,driverId:selectedDriver});
    if(!result.report?.ok){
      pushToast?.({title:"Private test not run",description:result.report?.reason||"",type:"error",ttl:3200});
      return;
    }
    setGameState(result.gameState);
    try{writeRollingAutosave(result.gameState);}catch{/* the daily autosave will catch up */}
    setLastReport(result.report);
    pushToast?.({
      title:"Private test complete",
      description:`${result.report.km.toLocaleString("en-US")} km · circuit knowledge ${result.report.track_knowledge_before} → ${result.report.track_knowledge_after}`,
      type:"success",
      ttl:3200,
    });
  };

  const report=lastReport||recent[0]||null;
  const reportTrackName=report?circuits.find((row)=>row.trackId===report.track_id)?.name||report.track_id:"";

  return <section className="rounded-xl border border-white/10 bg-[#12141c] text-slate-100 shadow-lg overflow-hidden">
    <div className="px-4 py-3 border-b border-white/10 flex flex-wrap items-center gap-3">
      <div>
        <div className="text-sm font-semibold">Private testing</div>
        <div className="text-xs text-slate-400">{availability.rules.allowed?`${availability.rules.note} Up to ${MAX_TEST_DAYS_PER_GAP} days before each Grand Prix.`:"Testing between Grands Prix."}</div>
      </div>
      <div className="flex-1"/>
      <div className="text-xs text-slate-400">
        Season: {ledger.days_used} day{ledger.days_used===1?"":"s"} · {ledger.km_used.toLocaleString("en-US")}{availability.rules.max_km?` / ${availability.rules.max_km.toLocaleString("en-US")}`:""} km
      </div>
    </div>
    {!availability.rules.allowed?<div className="p-4 text-sm text-slate-400">{availability.rules.note}</div>:<div className="grid gap-4 p-4 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="text-xs text-slate-400">Circuit
            <select value={selectedTrack} onChange={(e)=>setTrackId(e.target.value)} className="mt-1 w-full bg-slate-800 border border-white/10 rounded-md px-2 py-1.5 text-sm text-slate-100">
              {circuits.map((row)=><option key={row.trackId} value={row.trackId}>{row.name}{row.next?" (next)":""} · {trackTestKnowledge(gs,row.trackId)}</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-400">Driver
            <select value={selectedDriver} onChange={(e)=>setDriverId(e.target.value)} className="mt-1 w-full bg-slate-800 border border-white/10 rounded-md px-2 py-1.5 text-sm text-slate-100">
              {drivers.map((row)=><option key={row.driver_id} value={row.driver_id}>{row.name} ({row.role==="test"?"test driver":"race driver"})</option>)}
            </select>
          </label>
          <label className="text-xs text-slate-400">Days
            <select value={days} onChange={(e)=>setDays(Number(e.target.value))} className="mt-1 w-full bg-slate-800 border border-white/10 rounded-md px-2 py-1.5 text-sm text-slate-100">
              {[1,2,3].map((value)=><option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          {Object.values(TEST_PROGRAMMES).map((row)=><button
            type="button"
            key={row.id}
            onClick={()=>setProgrammeId(row.id)}
            className={"rounded-lg border px-3 py-2 text-left text-xs transition "+(programmeId===row.id?"border-sky-300/50 bg-sky-400/15":"border-white/10 bg-white/[0.03] hover:bg-white/[0.07]")}
          >
            <div className="font-semibold text-sm">{row.label}</div>
            <div className="mt-0.5 text-slate-400">{row.hint}</div>
            <div className="mt-1 text-[10px] text-slate-500">{row.kmPerDay} km a day</div>
          </button>)}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={run} disabled={!availability.allowed||!selectedTrack}>Run test · {money(availability.cost)}</Button>
          <span className="text-xs text-slate-400">
            {availability.allowed
              ?`${availability.km.toLocaleString("en-US")} km of ${programme?.label.toLowerCase()}. ${drivers.find((row)=>row.driver_id===selectedDriver)?.role==="race"?"A race driver gets tired; a test driver does not.":"Test driver at the wheel."}`
              :availability.reason}
          </span>
        </div>
        <p className="text-[11px] text-slate-500">Circuit knowledge (0–100) carries into that circuit's practice: the engineer's first setup is closer and practice gets further. It halves each season. Technical knowledge goes to the development ledger.</p>
      </div>
      <div className="space-y-3 text-xs">
        {report&&<div className="rounded-lg border border-white/10 bg-[#171d27] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">{lastReport?"Test result":"Last test"} · {report.date}</div>
          <div className="mt-1 font-semibold text-sm">{reportTrackName} · {report.programme_label}</div>
          <div className="mt-1 text-slate-300">{report.days} day{report.days>1?"s":""} · {report.km.toLocaleString("en-US")} km · {report.driver_name||"—"}</div>
          <div className="mt-1 text-slate-300">Circuit knowledge {report.track_knowledge_before} → <span className="text-sky-300 font-semibold">{report.track_knowledge_after}</span></div>
          <div className="mt-1 text-slate-400">{(report.technical_gains||[]).map((row)=>`${AREA_LABELS[row.area]||row.area} +${row.gain}`).join(" · ")}</div>
          <div className="mt-1 text-slate-400">Cost {money(report.cost)}{report.repair_cost?` + repairs ${money(report.repair_cost)}`:""}{report.incidents?` · ${report.incidents} incident${report.incidents>1?"s":""}`:""}{report.fatigue?` · fatigue +${report.fatigue}`:""}</div>
        </div>}
        {knownTracks.length>0&&<div className="rounded-lg border border-white/10 bg-[#171d27] p-3">
          <div className="text-[10px] uppercase tracking-wider text-slate-500">Circuit knowledge</div>
          {knownTracks.map((row)=><div key={row.id} className="mt-1 flex items-center gap-2">
            <span className="flex-1 truncate">{row.name}</span>
            <span className="h-1.5 w-20 rounded bg-white/10"><span className="block h-1.5 rounded bg-sky-400" style={{width:`${row.level}%`}}/></span>
            <span className="w-8 text-right tabular-nums">{row.level}</span>
          </div>)}
        </div>}
      </div>
    </div>}
  </section>;
}
