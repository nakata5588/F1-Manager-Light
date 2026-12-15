// src/pages/raceWeekend/RaceEventModal.jsx
// Pop-up for a race event (incident, flag, pit stop).
import React from "react";
import { DriverPortrait, TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import { Pause, X } from "lucide-react";
import { driverObject, driverName, teamName, tyreName, weatherStateLabel, liveEventText, raceEventLabel, raceEventIcon } from "./format.jsx";

export default function RaceEventModal({
  drivers,
  gs,
  liveRows,
  raceAutoPaused,
  selectedEventDriver,
  selectedEventDriverId,
  selectedEventPayload,
  selectedEventTeamId,
  selectedRaceEvent,
  setRaceAutoPaused,
  setSelectedRaceEvent,
  teams,
}){
  return <>
    {selectedRaceEvent?<div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4" onClick={()=>{setSelectedRaceEvent(null);setRaceAutoPaused(false);}}>
      <div className="w-full max-w-xl rounded-xl border border-white/15 bg-[#11161f] p-4 shadow-2xl" onClick={(event)=>event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {selectedRaceEvent?.type==="event_batch"
              ?<div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-sky-300">{raceEventIcon(selectedRaceEvent.events?.[0]||{},"h-6 w-6")}</div>
              :selectedEventDriverId
                ?<DriverPortrait driver={selectedEventDriver||{display_name:driverName(drivers,selectedEventDriverId)}} size="h-12 w-12" className="shrink-0 ring-white/10"/>
                :<div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-sky-300">{raceEventIcon(selectedRaceEvent,"h-6 w-6")}</div>}
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-[0.18em] text-slate-500">Race event · L{selectedRaceEvent.lap??"—"}{Number(selectedRaceEvent?.sector)>0?" · S"+selectedRaceEvent.sector:""}</div>
              <div className="mt-1 text-base font-semibold">{raceEventLabel(selectedRaceEvent)}</div>
              {raceAutoPaused?<div className="mt-1 inline-flex items-center gap-1 rounded border border-amber-400/20 bg-amber-500/[0.08] px-2 py-1 text-[9px] font-bold uppercase tracking-[0.12em] text-amber-300"><Pause className="h-3 w-3"/>Race automatically paused</div>:null}
              {selectedEventDriverId?<div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-slate-400">
                <TeamLogo teamId={selectedEventTeamId} name={teamName(teams,selectedEventTeamId)} size="h-5 w-5" className="shrink-0 p-0"/>
                <span className="truncate">{driverName(drivers,selectedEventDriverId)} · {teamName(teams,selectedEventTeamId)}</span>
              </div>:null}
            </div>
          </div>
          <button type="button" onClick={()=>{setSelectedRaceEvent(null);setRaceAutoPaused(false);}} className="rounded-md border border-white/10 bg-white/5 p-1.5 text-slate-400 hover:text-white"><X className="h-4 w-4"/></button>
        </div>
        {selectedRaceEvent?.type==="event_batch"
          ?<div className="mt-3 grid max-h-[60vh] gap-2 overflow-y-auto pr-1">
            {(selectedRaceEvent.events||[]).map((event,index)=>{
              const did=String(event?.driver_id||"");
              const tid=String(event?.team_id??liveRows.find((row)=>String(row?.driver_id||"")===did)?.team_id??"");
              return <div key={event?.event_key||index} className="rounded-lg border border-white/10 bg-black/20 p-3">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0 text-sky-300">{raceEventIcon(event,"h-5 w-5")}</div>
                  {did?<DriverPortrait driver={driverObject(drivers,did)||{display_name:driverName(drivers,did)}} size="h-9 w-9" className="shrink-0 ring-white/10"/>:null}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[10px] uppercase tracking-wide text-slate-500">
                      <span>{raceEventLabel(event)}</span>
                      {did?<><TeamLogo teamId={tid} name={teamName(teams,tid)} size="h-4 w-4" className="p-0"/><span className="normal-case tracking-normal">{driverName(drivers,did)}</span></>:null}
                    </div>
                    <div className="mt-1 text-sm leading-relaxed text-slate-200">{event?.display_text||liveEventText(event,drivers,gs?.tyres||gs?.dbTyres||[])}</div>
                  </div>
                </div>
              </div>;
            })}
          </div>
          :<>
            <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-sm leading-relaxed text-slate-200">
              {selectedRaceEvent?.display_text||liveEventText(selectedRaceEvent,drivers,gs?.tyres||gs?.dbTyres||[])}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
              {selectedRaceEvent?.driver_id?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Driver</div><div className="mt-1 font-semibold">{driverName(drivers,selectedRaceEvent.driver_id)}</div></div>:null}
              {(selectedRaceEvent?.control_type||selectedEventPayload?.to)?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Race control</div><div className="mt-1 font-semibold">{String(selectedRaceEvent?.control_type||selectedEventPayload?.to).replaceAll("_"," ")}</div></div>:null}
              {selectedEventPayload?.reason?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Reason</div><div className="mt-1 font-semibold">{String(selectedEventPayload.reason).replaceAll("_"," ")}</div></div>:null}
              {selectedEventPayload?.severity?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Severity</div><div className="mt-1 font-semibold">{String(selectedEventPayload.severity).replaceAll("_"," ")}</div></div>:null}
              {selectedEventPayload?.tyreTo?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Tyres</div><div className="mt-1 font-semibold">{tyreName(gs?.tyres||gs?.dbTyres||[],selectedEventPayload.tyreTo)}</div></div>:null}
              {Number.isFinite(Number(selectedEventPayload?.lossMs))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Pit loss</div><div className="mt-1 font-semibold">{(Number(selectedEventPayload.lossMs)/1000).toFixed(1)}s</div></div>:null}
              {Number.isFinite(Number(selectedEventPayload?.stationaryMs))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Stationary</div><div className="mt-1 font-semibold">{(Number(selectedEventPayload.stationaryMs)/1000).toFixed(1)}s</div></div>:null}
              {Number.isFinite(Number(selectedEventPayload?.pitLaneLossMs))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Pit lane loss</div><div className="mt-1 font-semibold">{(Number(selectedEventPayload.pitLaneLossMs)/1000).toFixed(1)}s</div></div>:null}
              {Number(selectedEventPayload?.queueDelayMs)>0?<div className="rounded bg-amber-500/10 p-2 text-amber-100"><div className="text-[9px] uppercase text-amber-400">{selectedEventPayload?.doubleStack?"Double-stack":"Pit queue"}</div><div className="mt-1 font-semibold">+{(Number(selectedEventPayload.queueDelayMs)/1000).toFixed(1)}s</div></div>:null}
              {selectedEventPayload?.refuelled?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Fuel added</div><div className="mt-1 font-semibold">{Number.isFinite(Number(selectedEventPayload?.fuelAddedKg))?Number(selectedEventPayload.fuelAddedKg).toFixed(1)+" kg":"Refuelled"}</div></div>:null}
              {selectedEventPayload?.crewError?<div className="rounded bg-rose-500/10 p-2 text-rose-200"><div className="text-[9px] uppercase text-rose-400">Pit crew</div><div className="mt-1 font-semibold">{Number(selectedEventPayload?.crewErrorDelayMs)>0?`Service error · +${(Number(selectedEventPayload.crewErrorDelayMs)/1000).toFixed(1)}s`:"Service error"}</div></div>:null}
              {Number.isFinite(Number(selectedRaceEvent?.stationary_s))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Stationary</div><div className="mt-1 font-semibold">{Number(selectedRaceEvent.stationary_s).toFixed(1)}s</div></div>:null}
              {Number.isFinite(Number(selectedRaceEvent?.pit_lane_loss_s))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Pit lane loss</div><div className="mt-1 font-semibold">{Number(selectedRaceEvent.pit_lane_loss_s).toFixed(1)}s</div></div>:null}
              {selectedRaceEvent?.crew_error?<div className="rounded bg-rose-500/10 p-2 text-rose-200"><div className="text-[9px] uppercase text-rose-400">Crew delay</div><div className="mt-1 font-semibold">+{Number(selectedRaceEvent.crew_error_delay_s||0).toFixed(1)}s</div></div>:null}
              {Number.isFinite(Number(selectedRaceEvent?.position_from))&&Number.isFinite(Number(selectedRaceEvent?.position_to))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Position</div><div className="mt-1 font-semibold">P{selectedRaceEvent.position_from} → P{selectedRaceEvent.position_to}</div></div>:null}
              {selectedRaceEvent?.weather_state?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Conditions</div><div className="mt-1 font-semibold">{weatherStateLabel(selectedRaceEvent.weather_state)}</div></div>:null}
              {Number.isFinite(Number(selectedRaceEvent?.rain_intensity))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Rain intensity</div><div className="mt-1 font-semibold">{Math.round(Number(selectedRaceEvent.rain_intensity)*100)}%</div></div>:null}
              {Number.isFinite(Number(selectedRaceEvent?.track_wetness))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Track wetness</div><div className="mt-1 font-semibold">{Math.round(Number(selectedRaceEvent.track_wetness)*100)}%</div></div>:null}
              {Number.isFinite(Number(selectedRaceEvent?.track_temp_c))?<div className="rounded bg-white/[0.04] p-2"><div className="text-[9px] uppercase text-slate-500">Track temp</div><div className="mt-1 font-semibold">{Number(selectedRaceEvent.track_temp_c).toFixed(1)}°C</div></div>:null}
            </div>
          </>}
      </div>
    </div>:null}
  </>;
}
