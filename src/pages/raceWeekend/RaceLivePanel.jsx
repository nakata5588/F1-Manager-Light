// src/pages/raceWeekend/RaceLivePanel.jsx
// Live race: playback, track view, timing and the player's car controls.
import React from "react";
import { PIT_PLANS, RACE_PACE_MODES, tyresForTeam, legalTyresForChosenDrySpecification } from "../../engine/RaceStrategyEngine.js";
import { DriverPortrait, TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import RaceViewRebuild from "../../components/race2/RaceViewRebuild.jsx";
import { Activity, Car, Flag, Gauge, Thermometer, Wrench, X } from "lucide-react";
import { LegacyTrack2DView, collectionRows, driverId, driverObject, driverName, teamName, tyreName, positionDelta, pitWindowLabel, conditionTone, paceTone, temperatureTone, TyreCompoundBadge, tyreTone, liveEventText, RaceFlagBanner } from "./format.jsx";

export default function RaceLivePanel({
  activeControlNotice,
  activeWindow,
  busy,
  cancelLiveCommand,
  canonicalRaceView,
  canonicalRedFlagLifecycle,
  canonicalRestartGridRows,
  canonicalRestartMonitor,
  drivers,
  fastForwardLiveRaceRestart,
  finalizeLiveRace,
  gs,
  liveRace,
  liveRows,
  liveTeamForecast,
  openRaceEvent,
  perform,
  playbackSectorMs,
  playerEntrants,
  playerTeamId,
  practiceTrackInputs,
  racePlaybackSpeed,
  racePlaying,
  raceStrategy,
  raceViewEvents,
  raceViewModel,
  redFlagLifecycle,
  repairRedFlagDamage,
  restartGridRows,
  restartLiveRace,
  restartMonitor,
  selectedLiveDriverId,
  selectedPlayerEntry,
  setLiveCommand,
  setRedFlagStrategy,
  setRedFlagTyre,
  setSelectedLiveDriverId,
  teams,
  timingSummary,
  trackState,
  usesCanonicalRaceRuntime,
  weekend,
}){
  return <>
    {activeWindow==="live"&&weekend.phase==="race"&&raceViewModel&&(
      <div className="relative overflow-hidden rounded-xl border border-white/10 bg-[#11161f] text-slate-100 shadow-xl">
        <div className="border-b border-white/10 bg-[#0b1017] p-2 md:p-3">
          {usesCanonicalRaceRuntime?<RaceViewRebuild
            view={canonicalRaceView}
            trackId={weekend?.track_id||raceStrategy?.track_snapshot?.track_id}
            year={weekend?.year||gs?.activeYear}
            drivers={drivers}
            teams={teams}
            teamBrands={gs?.teamBrands||gs?.team_brands||[]}
            playerTeamId={playerTeamId}
            selectedDriverId={selectedLiveDriverId}
            onSelectDriver={setSelectedLiveDriverId}
            playbackRunning={racePlaying}
            playbackSpeed={racePlaybackSpeed}
            forecastMessage={liveTeamForecast?.message||""}
          />:<React.Suspense fallback={<div className="flex min-h-[650px] items-center justify-center bg-[#101923] text-sm text-slate-500">Loading legacy race view…</div>}>
            <LegacyTrack2DView
            trackId={weekend?.track_id||raceStrategy?.track_snapshot?.track_id}
            year={weekend?.year||gs?.activeYear}
            round={weekend?.round??null}
            rows={liveRows}
            drivers={drivers}
            teams={teams}
            teamBrands={gs?.teamBrands||gs?.team_brands||[]}
            playerTeamId={playerTeamId}
            currentLap={raceViewModel?.current_lap||0}
            currentSector={raceViewModel?.current_sector||0}
            totalLaps={raceViewModel?.total_laps||raceStrategy?.track_snapshot?.laps||0}
            currentControl={raceViewModel?.current_control||"GREEN"}
            raceStatus={raceViewModel?.status||"running"}
            lastWeather={raceViewModel?.last_weather||raceStrategy?.weather_snapshot?.state||"SUNNY"}
            trackState={trackState}
            timingSummary={timingSummary}
            forecast={liveTeamForecast}
            events={raceViewEvents}
            selectedDriverId={selectedLiveDriverId}
            onSelectDriver={setSelectedLiveDriverId}
            onSelectEvent={(event)=>openRaceEvent(event)}
            playbackRunning={racePlaying}
            playbackSpeed={racePlaybackSpeed}
            playbackBaseSectorMs={playbackSectorMs}
            lapLengthKm={raceStrategy?.track_snapshot?.lap_length_km||practiceTrackInputs.lap_length_km||null}
            busy={busy}
            onRestartRace={()=>perform(restartLiveRace)}
            onConfirmResults={finalizeLiveRace}
            />
          </React.Suspense>}
          {activeControlNotice&&(
            usesCanonicalRaceRuntime
              ?["VSC","SAFETY_CAR","RED_FLAG","CHEQUERED"].includes(String(activeControlNotice.type||"").toUpperCase())
              :String(activeControlNotice.type)!=="GREEN"
          )?<div className="pointer-events-none absolute left-1/2 top-5 z-30 -translate-x-1/2">
            <RaceFlagBanner notice={activeControlNotice}/>
          </div>:null}
          {usesCanonicalRaceRuntime&&String(raceViewModel?.current_control||"").toUpperCase()==="RED_FLAG"&&canonicalRedFlagLifecycle?<div className="mt-2 rounded-lg border border-red-500/40 bg-red-950/70 px-3 py-2 shadow-lg">
            <div className="flex min-w-0 items-start gap-2">
              <Flag className="mt-0.5 h-5 w-5 shrink-0 fill-current text-red-300"/>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-black uppercase tracking-[0.18em] text-red-200">Race suspended</div>
                <div className="mt-0.5 text-[11px] text-red-100/80">
                  Lap {canonicalRedFlagLifecycle?.triggered_lap??raceViewModel?.current_lap??0} · Sector {canonicalRedFlagLifecycle?.triggered_sector??raceViewModel?.current_sector??1}
                  {canonicalRedFlagLifecycle?.holding_area?` · Cars held at ${String(canonicalRedFlagLifecycle.holding_area).replaceAll("_"," ")}`:""}
                </div>
                <div className="mt-0.5 text-[10px] text-red-200/65">
                  {canonicalRestartMonitor?.restart_authorized
                    ?`Race Control has cleared the restart window. Canonical playback will resume under ${String(canonicalRestartMonitor?.recommended_control||"GREEN").replaceAll("_"," ")} conditions.`
                    :"Race distance is frozen. Restart conditions are being evaluated by the canonical Race Control lifecycle."}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] text-red-100/60">
                  <span>Status {String(canonicalRestartMonitor?.status||canonicalRedFlagLifecycle?.phase||"suspended").replaceAll("_"," ")}</span>
                  <span>Checks {Number(canonicalRestartMonitor?.check_count||0)}</span>
                  <span>Safe streak {Number(canonicalRestartMonitor?.safe_streak||0)}/{Math.max(1,Number(canonicalRestartMonitor?.required_safe_checks||1))}</span>
                  {Number.isFinite(Number(canonicalRestartMonitor?.latest_score))?<span>Race Control score {Number(canonicalRestartMonitor.latest_score).toFixed(0)}</span>:null}
                  {canonicalRedFlagLifecycle?.work_policy?.label?<span>Work policy {canonicalRedFlagLifecycle.work_policy.label}</span>:null}
                </div>
              </div>
            </div>
            {canonicalRestartGridRows.length?<div className="mt-2 rounded-md border border-white/10 bg-black/20 p-2">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-200">Standing restart grid</div>
                  <div className="text-[8px] text-slate-500">
                    {canonicalRedFlagLifecycle?.restart_grid_source==="starting_grid"
                      ?"Race stopped at the start · qualifying grid restored"
                      :"Race stopped in progress · order frozen at the Red Flag"}
                  </div>
                </div>
                <div className="text-[8px] uppercase tracking-[0.10em] text-slate-500">{canonicalRestartGridRows.length} cars</div>
              </div>
              <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
                {canonicalRestartGridRows.map((row,index)=>{
                  const did=String(row?.driver_id||"");
                  const tid=String(row?.team_id||"");
                  return <div key={did||index} className="flex min-w-0 items-center gap-1.5 rounded border border-white/[0.06] bg-white/[0.025] px-1.5 py-1">
                    <span className="w-5 shrink-0 text-right text-[9px] font-black text-slate-100">P{row?.restart_position??index+1}</span>
                    <TeamLogo teamId={tid} name={teamName(teams,tid)} size="h-3.5 w-3.5" className="shrink-0 p-0"/>
                    <span className="truncate text-[9px] font-semibold text-slate-300">{driverName(drivers,did)}</span>
                  </div>;
                })}
              </div>
            </div>:null}
            <div className="mt-2 rounded-md border border-red-300/15 bg-red-950/20 px-2.5 py-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[9px] text-red-100/65">
                <div>
                  <span className="font-bold uppercase tracking-[0.10em] text-red-100">Red Flag work</span>
                  <span className="ml-2">Tyres, accident repairs and restart strategy are applied directly to canonical RaceState.</span>
                </div>
                <span>{(canonicalRedFlagLifecycle?.work_log||[]).length} action{(canonicalRedFlagLifecycle?.work_log||[]).length===1?"":"s"}</span>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {playerEntrants.map((entry)=>{
                  const did=String(entry?.driver_id||"");
                  const liveDriver=liveRows.find((row)=>String(row?.driver_id||"")===did);
                  if(!liveDriver)return null;
                  const teamTyres=tyresForTeam(gs,String(entry?.team_id||""));
                  const allowedTeamTyres=legalTyresForChosenDrySpecification(teamTyres,raceStrategy?.selections?.[did]?.start_tyre_id,raceStrategy?.rules_snapshot?.dry_specification_locked);
                  const strategy=raceStrategy?.selections?.[did]||{};
                  const workLocked=canonicalRedFlagLifecycle?.phase!=="suspended"||canonicalRedFlagLifecycle?.work_locked===true;
                  const damageComponents=liveDriver?.damage_state?.damaged_components||[];
                  const damagePace=Number(liveDriver?.damage_state?.pace_loss_s_per_lap||0);
                  const canRepair=Boolean(
                    damageComponents.length&&
                    canonicalRedFlagLifecycle?.work_policy?.genuine_accident_repair!==false
                  );
                  return <div key={did} className="rounded-md border border-red-300/15 bg-black/20 p-2">
                    <div className="mb-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-[10px] font-semibold text-red-50">{driverName(drivers,did)}</div>
                        <div className="text-[9px] text-red-100/45">Current: {liveDriver?.tyre?.compound||"—"} · {Number.isFinite(Number(liveDriver?.tyre?.condition))?Number(liveDriver.tyre.condition).toFixed(0)+"%":"—"}</div>
                        {damageComponents.length?<div className="mt-0.5 truncate text-[9px] text-amber-200/80">Damage: {damageComponents.map((item)=>String(item).replaceAll("_"," ")).join(", ")}{damagePace>0?` · +${damagePace.toFixed(2)}s/lap`:""}</div>:null}
                      </div>
                      {canRepair?<button
                        type="button"
                        title="Repair accident damage during Red Flag"
                        disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                        onClick={()=>perform(()=>repairRedFlagDamage({driverId:did}))}
                        className="shrink-0 rounded-md border border-amber-300/25 bg-amber-500/10 px-2 py-1.5 text-[8px] font-bold uppercase tracking-[0.08em] text-amber-100 hover:bg-amber-500/20 disabled:opacity-40"
                      >Repair</button>:null}
                    </div>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <label className="grid gap-0.5">
                        <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Restart tyre</span>
                        <select
                          disabled={busy||workLocked||Boolean(liveDriver?.retired)||canonicalRedFlagLifecycle?.work_policy?.tyre_change===false}
                          className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                          value={liveDriver?.tyre?.tyre_id||""}
                          onChange={(e)=>{if(e.target.value)perform(()=>setRedFlagTyre({driverId:did,tyreId:e.target.value}));}}
                        >
                          {allowedTeamTyres.map((tyre)=><option key={tyre.tyre_id} value={tyre.tyre_id}>{tyre.compound_name}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-0.5">
                        <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Restart pace</span>
                        <select
                          disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                          className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                          value={liveDriver?.current_pace||strategy?.pace_mode||"balanced"}
                          onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,paceMode:e.target.value}))}
                        >
                          {Object.values(RACE_PACE_MODES).map((mode)=><option key={mode.id} value={mode.id}>{mode.label}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-0.5">
                        <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Pit plan</span>
                        <select
                          disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                          className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                          value={liveDriver?.pit_plan||strategy?.pit_plan||"adaptive"}
                          onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,pitPlan:e.target.value}))}
                        >
                          {Object.values(PIT_PLANS).map((plan)=><option key={plan.id} value={plan.id}>{plan.label}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-0.5">
                        <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Next tyre</span>
                        <select
                          disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                          className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                          value={liveDriver?.next_tyre_id||strategy?.next_tyre_id||teamTyres[0]?.tyre_id||""}
                          onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,nextTyreId:e.target.value}))}
                        >
                          {allowedTeamTyres.map((tyre)=><option key={tyre.tyre_id} value={tyre.tyre_id}>{tyre.compound_name}</option>)}
                        </select>
                      </label>
                    </div>
                  </div>;
                })}
              </div>
            </div>
          </div>:null}
          {!usesCanonicalRaceRuntime&&liveRace?.status==="red_flag"?<div className="mt-2 rounded-lg border border-red-500/40 bg-red-950/70 px-3 py-2 shadow-lg">
            <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
              <div className="flex min-w-0 items-start gap-2">
                <Flag className="mt-0.5 h-5 w-5 shrink-0 fill-current text-red-300"/>
                <div className="min-w-0">
                  <div className="text-xs font-black uppercase tracking-[0.18em] text-red-200">Race suspended</div>
                  <div className="mt-0.5 text-[11px] text-red-100/80">
                    Lap {liveRace?.current_lap||0} · Sector {liveRace?.current_sector||1}
                    {redFlagLifecycle?.holding_area?` · Cars held at ${String(redFlagLifecycle.holding_area).replaceAll("_"," ")}`:""}
                  </div>
                  <div className="mt-0.5 text-[10px] text-red-200/65">
                    {restartMonitor?.restart_authorized
                      ?"Conditions have improved. Set the restart strategy, review the standing grid, then restart the race."
                      :"Race distance is frozen. Fast-forward the suspension until Race Control finds safe restart conditions."}
                  </div>
                  {restartMonitor?.restart_authorized?<div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[9px] text-emerald-200/75">
                    <span>Restart window open</span>
                    <span>{restartMonitor?.recommended_control==="SAFETY_CAR"?"Safety Car":"Green"} restart</span>
                    {Number.isFinite(Number(trackState?.rain_intensity))?<span>Rain {Math.round(Number(trackState.rain_intensity)*100)}%</span>:null}
                    {Number.isFinite(Number(trackState?.track_wetness))?<span>Wet {Math.round(Number(trackState.track_wetness)*100)}%</span>:null}
                    {Number.isFinite(Number(trackState?.grip_index))?<span>Grip {Number(trackState.grip_index).toFixed(0)}</span>:null}
                  </div>:null}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={()=>perform(restartMonitor?.restart_authorized?restartLiveRace:fastForwardLiveRaceRestart)}
                className={"shrink-0 rounded-md border px-3 py-2 text-xs font-black uppercase tracking-[0.12em] disabled:opacity-50 "+(restartMonitor?.restart_authorized
                  ?"border-emerald-300/40 bg-emerald-500/15 text-emerald-100 hover:bg-emerald-500/25"
                  :"border-red-300/35 bg-red-500/15 text-red-100 hover:bg-red-500/25")}
              >
                {restartMonitor?.restart_authorized?"Restart race":"Fast-forward"}
              </button>
            </div>

            {restartMonitor?.restart_authorized?<div className="mt-2 grid gap-2">
              <div className="rounded-md border border-white/10 bg-black/20 p-2">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[9px] font-black uppercase tracking-[0.12em] text-slate-200">Standing restart grid</div>
                    <div className="text-[8px] text-slate-500">
                      {redFlagLifecycle?.restart_grid_source==="starting_grid"
                        ?"Race stopped at the start · qualifying grid restored"
                        :"Race stopped in progress · order frozen at the Red Flag"}
                    </div>
                  </div>
                  <div className="text-[8px] uppercase tracking-[0.10em] text-slate-500">{restartGridRows.length} cars</div>
                </div>
                <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
                  {restartGridRows.map((row,index)=>{
                    const did=String(row?.driver_id||"");
                    const tid=String(row?.team_id||"");
                    return <div key={did||index} className="flex min-w-0 items-center gap-1.5 rounded border border-white/[0.06] bg-white/[0.025] px-1.5 py-1">
                      <span className="w-5 shrink-0 text-right text-[9px] font-black text-slate-100">P{row?.restart_position??index+1}</span>
                      <TeamLogo teamId={tid} name={teamName(teams,tid)} size="h-3.5 w-3.5" className="shrink-0 p-0"/>
                      <span className="truncate text-[9px] font-semibold text-slate-300">{driverName(drivers,did)}</span>
                    </div>;
                  })}
                </div>
              </div>

              <div className="rounded-md border border-red-300/15 bg-red-950/20 px-2.5 py-2">
                <div className="mb-2 text-[9px] text-red-100/65">
                  <span className="font-bold uppercase tracking-[0.10em] text-red-100">Restart strategy</span>
                  <span className="ml-2">Tyres and strategy may be changed while the race remains suspended.</span>
                </div>
                <div className="grid gap-2 md:grid-cols-2">
                  {playerEntrants.map((entry)=>{
                    const did=String(entry?.driver_id||"");
                    const liveDriver=liveRows.find((row)=>String(row?.driver_id||"")===did);
                    const teamTyres=tyresForTeam(gs,String(entry?.team_id||""));
                  const allowedTeamTyres=legalTyresForChosenDrySpecification(teamTyres,raceStrategy?.selections?.[did]?.start_tyre_id,raceStrategy?.rules_snapshot?.dry_specification_locked);
                    const strategy=raceStrategy?.selections?.[did]||{};
                    const workLocked=redFlagLifecycle?.phase!=="suspended"||redFlagLifecycle?.work_locked===true;
                    const damageComponents=liveDriver?.damage_state?.damaged_components||[];
                    const damagePace=Number(liveDriver?.damage_state?.pace_loss_s_per_lap||0);
                    const canRepair=Boolean(
                      damageComponents.length&&
                      redFlagLifecycle?.work_policy?.genuine_accident_repair!==false
                    );
                    return <div key={did} className="rounded-md border border-red-300/15 bg-black/20 p-2">
                      <div className="mb-2 flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-[10px] font-semibold text-red-50">{driverName(drivers,did)}</div>
                          <div className="text-[9px] text-red-100/45">Current: {liveDriver?.tyre?.compound||"—"} · {Number.isFinite(Number(liveDriver?.tyre?.condition))?Number(liveDriver.tyre.condition).toFixed(0)+"%":"—"}</div>
                          {damageComponents.length?<div className="mt-0.5 truncate text-[9px] text-amber-200/80">Damage: {damageComponents.map((item)=>String(item).replaceAll("_"," ")).join(", ")}{damagePace>0?` · +${damagePace.toFixed(2)}s/lap`:""}</div>:null}
                        </div>
                        {canRepair?<button
                          type="button"
                          title="Repair accident damage during Red Flag"
                          disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                          onClick={()=>perform(()=>repairRedFlagDamage({driverId:did}))}
                          className="shrink-0 rounded-md border border-amber-300/25 bg-amber-500/10 px-2 py-1.5 text-[8px] font-bold uppercase tracking-[0.08em] text-amber-100 hover:bg-amber-500/20 disabled:opacity-40"
                        >
                          Repair
                        </button>:null}
                      </div>
                      <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
                        <label className="grid gap-0.5">
                          <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Restart tyre</span>
                          <select
                            disabled={busy||workLocked||Boolean(liveDriver?.retired)||redFlagLifecycle?.work_policy?.tyre_change===false}
                            className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                            value={liveDriver?.tyre?.tyre_id||""}
                            onChange={(e)=>{if(e.target.value)perform(()=>setRedFlagTyre({driverId:did,tyreId:e.target.value}));}}
                          >
                            {allowedTeamTyres.map((tyre)=><option key={tyre.tyre_id} value={tyre.tyre_id}>{tyre.compound_name}</option>)}
                          </select>
                        </label>
                        <label className="grid gap-0.5">
                          <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Restart pace</span>
                          <select
                            disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                            className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                            value={strategy?.pace_mode||"balanced"}
                            onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,paceMode:e.target.value}))}
                          >
                            {Object.values(RACE_PACE_MODES).map((mode)=><option key={mode.id} value={mode.id}>{mode.label}</option>)}
                          </select>
                        </label>
                        <label className="grid gap-0.5">
                          <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Pit plan</span>
                          <select
                            disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                            className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                            value={strategy?.pit_plan||"adaptive"}
                            onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,pitPlan:e.target.value}))}
                          >
                            {Object.values(PIT_PLANS).map((plan)=><option key={plan.id} value={plan.id}>{plan.label}</option>)}
                          </select>
                        </label>
                        <label className="grid gap-0.5">
                          <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Next tyre</span>
                          <select
                            disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                            className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                            value={strategy?.next_tyre_id||teamTyres[0]?.tyre_id||""}
                            onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,nextTyreId:e.target.value}))}
                          >
                            {allowedTeamTyres.map((tyre)=><option key={tyre.tyre_id} value={tyre.tyre_id}>{tyre.compound_name}</option>)}
                          </select>
                        </label>
                        {strategy?.pit_plan==="one_stop"?<label className="grid gap-0.5">
                          <span className="text-[8px] font-bold uppercase tracking-[0.08em] text-red-100/45">Planned stop lap</span>
                          <input
                            type="number"
                            min={Math.max(2,Number(liveRace?.current_lap||1)+1)}
                            max={Math.max(2,Number(liveRace?.total_laps||2)-1)}
                            disabled={busy||workLocked||Boolean(liveDriver?.retired)}
                            className="rounded-md border border-red-300/20 bg-[#16090b] px-2 py-1.5 text-[10px] text-red-50 disabled:opacity-40"
                            value={strategy?.planned_stop_lap??Math.round(Number(liveRace?.total_laps||10)/2)}
                            onChange={(e)=>perform(()=>setRedFlagStrategy({driverId:did,plannedStopLap:Number(e.target.value)}))}
                          />
                        </label>:null}
                      </div>
                    </div>;
                  })}
                </div>
              </div>
            </div>:null}
          </div>:null}
        </div>

        {selectedPlayerEntry?<div className="absolute bottom-3 left-1/2 z-50 w-[min(900px,calc(100%-2rem))] -translate-x-1/2 rounded-xl border border-white/15 bg-[#0b0f16]/92 p-1.5 shadow-[0_-10px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl lg:left-[358px] lg:right-[266px] lg:w-auto lg:translate-x-0">
          <div className="grid gap-2">
            {playerEntrants.filter((entry)=>String(entry?.driver_id||"")===String(selectedLiveDriverId||"")).map((entry)=>{
              const did=String(entry.driver_id);
              const driver=driverObject(drivers,did);
              const teamTyres=tyresForTeam(gs,String(entry.team_id??""));
              const allowedTeamTyres=legalTyresForChosenDrySpecification(teamTyres,raceStrategy?.selections?.[did]?.start_tyre_id,raceStrategy?.rules_snapshot?.dry_specification_locked);
              const commands=usesCanonicalRaceRuntime
                ?collectionRows(raceViewModel?.pending_commands).filter((row)=>String(row?.driverId??row?.driver_id??"")===did)
                :(raceStrategy?.live_commands?.[did]||[]);
              const liveDriver=liveRows.find((row)=>String(row.driver_id)===did);
              const liveIndex=liveRows.findIndex((row)=>String(row?.driver_id||"")===did);
              const behindLive=liveIndex>=0?liveRows[liveIndex+1]||null:null;
              const intervalText=(value)=>{
                const n=Number(value);
                return Number.isFinite(n)&&n>=0?`+${(n/1000).toFixed(3)}`:"—";
              };
              const aheadGap=Number(liveDriver?.position)===1?"LEAD":intervalText(liveDriver?.gap_to_previous_ms??liveDriver?.interval_ms);
              const behindGap=behindLive?intervalText(behindLive?.gap_to_previous_ms??behindLive?.interval_ms):"—";
              const damagedComponents=Array.isArray(liveDriver?.damage_state?.damaged_components)?liveDriver.damage_state.damaged_components:[];
              const hasRepairableDamage=damagedComponents.length>0;
              const hasFrontWingDamage=damagedComponents.includes("front_wing");
              const latestPace=liveDriver?.current_pace||commands.filter((row)=>row.type==="pace").at(-1)?.pace_mode||raceStrategy?.selections?.[did]?.pace_mode||"balanced";
              const unavailable=String(raceViewModel?.status||"")!=="running"||Boolean(liveDriver?.retired);
              const compound=liveDriver?.tyre?.compound||"—";
              const pending=usesCanonicalRaceRuntime
                ?commands
                :commands.filter((row)=>Number(row?.effective_lap)>Number(liveRace?.current_lap||0));
              const teammateEntry=playerEntrants.find((candidate)=>String(candidate?.driver_id??"")!==did)||null;
              const teammateId=String(teammateEntry?.driver_id??"");
              const teammateLive=teammateId?liveRows.find((row)=>String(row?.driver_id??"")===teammateId):null;
              const teammateGapMs=Number(teammateLive?.gap_to_previous_ms??teammateLive?.interval_ms);
              const canYieldToTeammate=Boolean(
                teammateId&&liveDriver&&!liveDriver?.retired&&teammateLive&&!teammateLive?.retired&&
                Number(teammateLive?.position)===Number(liveDriver?.position)+1&&
                (!Number.isFinite(teammateGapMs)||teammateGapMs<=3500)&&
                !liveDriver?.team_order?.active&&
                !pending.some((command)=>command?.type==="team_order")
              );
              const lastFeedback=!liveDriver?.retired?collectionRows(raceViewModel?.events).slice().reverse().find((event)=>event?.type==="driver_feedback"&&String(event?.driver_id||"")===did)||null:null;
              return <div className={"relative flex min-h-[60px] items-center gap-2 overflow-x-auto rounded-lg border p-1.5 pr-9 "+(liveDriver?.retired?"border-red-900/70 bg-red-950/80":"border-white/10 bg-[#171d27]")} key={did}>
                <button type="button" onClick={()=>setSelectedLiveDriverId("")} title="Close driver controls" className="absolute right-2 top-2 rounded border border-white/10 bg-black/25 p-1 text-slate-500 hover:bg-white/[0.08] hover:text-slate-200"><X className="h-3.5 w-3.5"/></button>
                <DriverPortrait driver={driver||{display_name:driverName(drivers,did)}} size="h-9 w-9" className="shrink-0 self-center ring-white/10"/>
                <div className="min-w-[155px] max-w-[220px] shrink-0">
                  <div className="truncate text-[11px] font-semibold">{driverName(drivers,did)}</div>
                  <div className="text-[10px] text-slate-500">P{liveDriver?.position??"—"} · Δ lap {positionDelta(liveDriver?.position_change_last_lap)} · grid {positionDelta(liveDriver?.position_gain)}</div>
                  <div className="text-[10px] text-sky-300">{usesCanonicalRaceRuntime
                    ?(Number.isFinite(Number(liveDriver?.planned_stop_lap))?`Planned stop L${liveDriver.planned_stop_lap}`:"No planned stop")
                    :(liveDriver?.pit_window?`${pitWindowLabel(liveDriver.pit_window)} · pit now ~P${liveDriver?.pit_rejoin_position??"—"}`:"No planned pit window")}</div>
                  {usesCanonicalRaceRuntime&&liveDriver?.team_order?.active?<div className="mt-0.5 text-[10px] font-semibold text-violet-300">Team order active · letting {driverName(drivers,liveDriver.team_order.teammateDriverId)} through</div>:null}
                  {usesCanonicalRaceRuntime
                    ?<div className="mt-1 truncate text-[10px] leading-snug text-cyan-300/90" title={pending.length?pending.map((command)=>String(command?.type||"order")).join(", "):"No queued orders"}><span className="text-slate-500">Queued orders:</span> {pending.length?pending.map((command)=>{
                      const type=String(command?.type||"order");
                      if(type==="pace")return "pace "+String(command?.payload?.paceMode||"balanced");
                      if(type==="pit")return "pit"+(command?.payload?.tyreId?" → "+tyreName(teamTyres,command.payload.tyreId):"");
                      if(type==="team_order")return "let "+driverName(drivers,command?.payload?.teammateDriverId??command?.payload?.teammate_id)+" through";
                      return type.replaceAll("_"," ");
                    }).join(" · "):"—"}</div>
                    :<div className="mt-1 truncate text-[10px] leading-snug text-cyan-300/90" title={liveDriver?.retired?"No further feedback after retirement.":lastFeedback?liveEventText(lastFeedback,drivers,gs?.tyres||gs?.dbTyres||[]):"—"}><span className="text-slate-500">Last feedback:</span> {liveDriver?.retired?"No further feedback after retirement.":lastFeedback?liveEventText(lastFeedback,drivers,gs?.tyres||gs?.dbTyres||[]):"—"}</div>}
                </div>

                <div className="flex min-w-max flex-1 items-center justify-end gap-2">
                  <div className="flex min-w-max flex-nowrap items-center gap-1 text-[9px]">
                    <span title="Tyre / age" className={"inline-flex items-center gap-1 rounded px-2 py-1 font-bold "+tyreTone(compound)}><TyreCompoundBadge compound={compound} age={liveDriver?.tyre?.age_laps??0} compact/></span>
                    <span title="Tyre condition" className={"inline-flex items-center gap-1 rounded px-2 py-1 font-semibold "+conditionTone(liveDriver?.tyre?.condition)}><Activity className="h-3 w-3"/>{Number.isFinite(Number(liveDriver?.tyre?.condition))?Number(liveDriver.tyre.condition).toFixed(0)+"%":"—"}</span>
                    <span title="Tyre temperature" className={"inline-flex items-center gap-1 rounded bg-white/[0.04] px-2 py-1 "+temperatureTone(liveDriver?.tyre?.temperature_c)}><Thermometer className="h-3 w-3"/>{Number.isFinite(Number(liveDriver?.tyre?.temperature_c))?Number(liveDriver.tyre.temperature_c).toFixed(0)+"°":"—"}</span>
                    <span title="Current speed" className="inline-flex items-center gap-1 rounded bg-white/[0.04] px-2 py-1 font-mono text-slate-200"><Gauge className="h-3 w-3"/>{Number.isFinite(Number(liveDriver?.speed_kmh))?Math.round(Number(liveDriver.speed_kmh))+" km/h":"—"}</span>
                    <span title="Gap to car ahead" className="inline-flex items-center gap-1 rounded bg-white/[0.04] px-2 py-1 font-mono text-slate-300">↑ {aheadGap}</span>
                    <span title="Gap to car behind" className="inline-flex items-center gap-1 rounded bg-white/[0.04] px-2 py-1 font-mono text-slate-300">↓ {behindGap}</span>
                    <span
                      title={damagedComponents.length?damagedComponents.map((component)=>String(component).replaceAll("_"," ")).join(", "):"Car clear"}
                      className={"inline-flex items-center gap-1 rounded px-2 py-1 font-semibold "+(damagedComponents.length?"bg-rose-500/10 text-rose-300":"bg-emerald-500/10 text-emerald-300")}
                    ><Wrench className="h-3 w-3"/>{damagedComponents.length?"DMG · "+String(liveDriver?.damage_severity||liveDriver?.damage_state?.severity||"minor").toUpperCase():"CLEAR"}</span>
                  </div>

                  <div className="flex min-w-max flex-nowrap items-center gap-1.5 border-l border-white/10 pl-2">
                    {liveDriver?.retired
                      ?<span className="rounded border border-red-700/40 bg-red-900/60 px-3 py-2 text-[10px] font-bold text-red-200">DNF · CONTROLS LOCKED</span>
                      :<>
                        <Gauge className="h-4 w-4 shrink-0 text-slate-500"/>
                        <select title="Pace next lap" disabled={unavailable} className={"rounded-md border border-white/10 px-2 py-1.5 text-xs disabled:opacity-50 "+paceTone(latestPace)} value={latestPace} onChange={(e)=>setLiveCommand({driverId:did,type:"pace",paceMode:e.target.value})}>
                          {Object.values(RACE_PACE_MODES).map((mode)=><option className="bg-[#11161f] text-slate-100" key={mode.id} value={mode.id}>{mode.label}</option>)}
                        </select>
                        <select
                          title="Pit service next lap"
                          disabled={unavailable}
                          className="rounded-md border border-white/10 bg-[#0f141d] px-2 py-1.5 text-xs text-slate-100 disabled:opacity-50"
                          value=""
                          onChange={(e)=>{
                            const value=String(e.target.value||"");
                            if(!value)return;
                            const [action,selectedTyre]=value.split("|");
                            if(action==="tyre")setLiveCommand({driverId:did,type:"pit",tyreId:selectedTyre});
                            else if(action==="repair")setLiveCommand({driverId:did,type:"pit",tyreChange:false,repairDamage:true});
                            else if(action==="front_wing")setLiveCommand({driverId:did,type:"pit",tyreChange:false,repairComponents:["front_wing"]});
                            else if(action==="tyre_repair")setLiveCommand({driverId:did,type:"pit",tyreId:selectedTyre,repairDamage:true});
                            else if(action==="tyre_front_wing")setLiveCommand({driverId:did,type:"pit",tyreId:selectedTyre,repairComponents:["front_wing"]});
                          }}
                        >
                          <option value="">Stay out</option>
                          {allowedTeamTyres.map((tyre)=><option key={"tyre-"+tyre.tyre_id} value={"tyre|"+tyre.tyre_id}>Pit → {tyre.compound_name}</option>)}
                          {hasFrontWingDamage?<option value="front_wing">Pit → Replace front wing only</option>:null}
                          {hasRepairableDamage?<option value="repair">Pit → Repair damage only</option>:null}
                          {hasFrontWingDamage?allowedTeamTyres.map((tyre)=><option key={"wing-"+tyre.tyre_id} value={"tyre_front_wing|"+tyre.tyre_id}>Pit → {tyre.compound_name} + front wing</option>):null}
                          {hasRepairableDamage?allowedTeamTyres.map((tyre)=><option key={"repair-"+tyre.tyre_id} value={"tyre_repair|"+tyre.tyre_id}>Pit → {tyre.compound_name} + repair damage</option>):null}
                        </select>
                        {canYieldToTeammate?<button
                          type="button"
                          title={"Team order: let "+driverName(drivers,teammateId)+" through"}
                          onClick={()=>setLiveCommand({driverId:did,type:"team_order",teamOrder:"yield",teammateId})}
                          className="rounded-md border border-violet-400/30 bg-violet-500/10 px-2 py-1.5 text-[10px] font-semibold text-violet-200 hover:bg-violet-500/20"
                        >Let {driverName(drivers,teammateId).split(" ").at(-1)} through</button>:null}
                        {pending.length
                          ?<button type="button" disabled={unavailable} onClick={()=>cancelLiveCommand({driverId:did})} className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2 py-1.5 text-[10px] font-semibold text-amber-200 disabled:opacity-40">Cancel Order</button>
                          :null}
                      </>}
                  </div>
                </div>
              </div>;
            })}
          </div>
        </div>:null}
      </div>
    )}
  </>;
}
