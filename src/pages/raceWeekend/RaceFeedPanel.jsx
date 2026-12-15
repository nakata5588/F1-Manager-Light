// src/pages/raceWeekend/RaceFeedPanel.jsx
// Race feed: the events of the race as they happen.
import React from "react";
import { DriverPortrait, TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import { driverObject, driverName, teamName, liveEventText, raceEventLabel, raceEventTone, raceEventDamageFacts, raceEventIcon } from "./format.jsx";

export default function RaceFeedPanel({
  activeWindow,
  allRaceEvents,
  drivers,
  gs,
  liveRows,
  openRaceEvent,
  raceFeedGroups,
  raceViewModel,
  teams,
  weekend,
}){
  return <>
    {activeWindow==="race_feed"&&weekend.phase==="race"&&raceViewModel&&(
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#11161f] text-slate-100 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#0b1017] px-4 py-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500">Race History</div>
            <h3 className="mt-0.5 text-base font-semibold">Race Feed</h3>
            <div className="text-[10px] text-slate-500">Chronological race-control, incident, pit, weather and team-command history grouped by lap.</div>
          </div>
          <div className="text-right text-[10px] text-slate-500">
            <div>L{raceViewModel.current_lap||0}/{raceViewModel.total_laps||0}{Number(raceViewModel.current_sector)>0?` · S${raceViewModel.current_sector}`:""}</div>
            <div>{allRaceEvents.length} recorded events</div>
          </div>
        </div>
        <div className="max-h-[72vh] overflow-y-auto p-3">
          <div className="grid gap-3">
            {raceFeedGroups.map((group)=>(
              <section key={group.lap} className="overflow-hidden rounded-lg border border-white/10 bg-[#0c1118]">
                <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.025] px-3 py-2">
                  <div className="text-[11px] font-black tracking-wide text-slate-200">{group.lap>0?`LAP ${group.lap}`:"PRE-RACE"}</div>
                  <div className="text-[9px] uppercase tracking-[0.12em] text-slate-600">{group.events.length} event{group.events.length===1?"":"s"}</div>
                </div>
                <div className="grid gap-1.5 p-1.5">
                  {group.clusters.map((cluster,clusterIndex)=>(
                    <div
                      key={cluster.key+"-"+clusterIndex}
                      className="overflow-hidden rounded-md border border-white/[0.07] bg-black/[0.12]"
                    >
                      {cluster.events.length>1?<div className="flex items-center justify-between border-b border-white/[0.06] bg-white/[0.025] px-2.5 py-1.5">
                        <div className="flex items-center gap-1.5 text-[8px] font-bold uppercase tracking-[0.10em] text-slate-500">
                          <span>{cluster.sector>0?`S${cluster.sector}`:"—"}</span>
                          <span>{raceEventLabel(cluster.events[0])}</span>
                        </div>
                        <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[8px] font-black text-slate-400">{cluster.events.length} events</span>
                      </div>:null}
                      <div className="divide-y divide-white/[0.05]">
                        {cluster.events.map((event,index)=>{
                          const did=String(event?.driver_id||"");
                          const tid=String(event?.team_id??liveRows.find((row)=>String(row?.driver_id||"")===did)?.team_id??"");
                          const tone=raceEventTone(event);
                          const damageFacts=raceEventDamageFacts(event);
                          const driver=did?driverObject(drivers,did):null;
                          return <button
                            type="button"
                            key={event?.event_key||event?.id||`${group.lap}-${clusterIndex}-${index}`}
                            onClick={()=>openRaceEvent(event)}
                            className={`grid w-full grid-cols-[42px_30px_minmax(0,1fr)] items-start gap-2 border-l-2 px-3 py-2.5 text-left transition hover:bg-white/[0.05] ${tone.border} ${tone.bg}`}
                          >
                            <div className="pt-1 font-mono text-[9px] text-slate-500">{Number(event?.sector)>0?`S${event.sector}`:"—"}</div>
                            <div className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-black/25 ${tone.icon}`}>
                              {raceEventIcon(event,"h-4 w-4")}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-[9px] uppercase tracking-[0.10em] text-slate-500">
                                <span>{raceEventLabel(event)}</span>
                                {did?<><DriverPortrait driver={driver||{display_name:driverName(drivers,did)}} size="h-4 w-4" className="p-0 ring-white/10"/><TeamLogo teamId={tid} name={teamName(teams,tid)} size="h-3.5 w-3.5" className="p-0"/><span className="normal-case tracking-normal text-slate-400">{driverName(drivers,did)}</span></>:null}
                              </div>
                              <div className="mt-0.5 text-[11px] leading-relaxed text-slate-200">{event?.display_text||liveEventText(event,drivers,gs?.tyres||gs?.dbTyres||[])}</div>
                              {damageFacts?<div className="mt-1 flex flex-wrap gap-1">
                                {damageFacts.overall!=null?<span className="rounded border border-orange-400/20 bg-orange-500/10 px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wide text-orange-200">Damage {damageFacts.overall}%</span>:null}
                                {damageFacts.components.map((component)=><span key={component.key} className="rounded border border-white/10 bg-black/20 px-1.5 py-0.5 text-[8px] text-slate-400">{component.label}{component.pct==null?"":` ${component.pct}%`}</span>)}
                              </div>:null}
                            </div>
                          </button>;
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            {!raceFeedGroups.length?<div className="rounded-lg border border-dashed border-white/10 px-4 py-8 text-center text-sm text-slate-600">No race events recorded yet.</div>:null}
          </div>
        </div>
      </div>
    )}
  </>;
}
