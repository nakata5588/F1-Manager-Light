// src/components/session/hud/RaceDriverCard.jsx
// Race-day driver card for the session HUD: position and gaps, tyres, fuel,
// and the pit wall's orders (pace, engine, wheel-to-wheel, team, box call).
// Orders go through the canonical race command queue, like the old rail.

import React,{useState}from "react";
import { useGame } from "../../../state/GameStore.js";
import { driverName } from "../../race2/RaceViewRebuild.jsx";
import { ActionButton, Chip, HudPanel, StatBar, TyreDot, TyreGauge, finite } from "./SessionHud.jsx";

const PACE=[["conserve","Save"],["balanced","Bal."],["attack","Attack"]];
const ENGINE=[["save","Save"],["normal","Norm."],["push","Push"]];
const FIGHT=[["defend","Defend"],["normal","Norm."],["attack","Attack"]];

function gapText(ms,lapsBehind=0){
  if(lapsBehind>0)return `+${lapsBehind} lap${lapsBehind>1?"s":""}`;
  const value=finite(ms,null);
  return value==null?"—":`${(value/1000).toFixed(1)}s`;
}

function Row({label,children}){
  return <div className="mt-1 flex flex-wrap items-center gap-1">
    <span className="w-12 text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">{label}</span>
    {children}
  </div>;
}

export function RaceDriverCard({row,behind,teammate,drivers,view}){
  const setCommand=useGame((s)=>s.setRaceWeekendLiveCommand);
  const cancelCommand=useGame((s)=>s.cancelRaceWeekendLiveCommand);
  const [busy,setBusy]=useState(false);
  const [boxTyre,setBoxTyre]=useState(null);
  const [repair,setRepair]=useState(false);
  if(!row)return null;
  const did=String(row.driver_id||"");
  const running=String(view?.status||"running")==="running"&&!row.retired;
  const disabled=busy||!running;
  const send=async(command)=>{
    if(busy)return;
    setBusy(true);
    try{await setCommand?.({driverId:did,...command});}finally{setBusy(false);}
  };
  const withdraw=async()=>{
    if(busy)return;
    setBusy(true);
    try{await cancelCommand?.({driverId:did,type:"pit"});}finally{setBusy(false);}
  };
  const lapsLeft=Math.max(0,finite(view?.total_laps,0)-finite(row.lap,1)+1);
  const fuel=finite(row.fuel_kg,null);
  const pitCall=row.pit_call||null;
  const inPit=Boolean(row.pit_state?.active);
  const damaged=(row.damaged_components||[]).length>0;
  const penaltyS=finite(row.penalty_time_s,0);
  const penaltyNote=[
    row.drive_through_active?"serving drive-through":row.drive_through_pending?"drive-through to serve":null,
    penaltyS>0?`+${penaltyS%1?penaltyS.toFixed(1):penaltyS}s on race time`:null,
    row.under_investigation?"under investigation":null,
  ].filter(Boolean);
  const tyreOptions=row.tyre_options||[];
  const box=()=>{
    const command={type:"pit"};
    if(boxTyre)command.tyreId=boxTyre;else command.tyreChange=false;
    if(repair)command.repairDamage=true;
    send(command);
    setBoxTyre(null);setRepair(false);
  };

  return <HudPanel className="p-2">
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="truncate text-[13px] font-black text-slate-50"><span className="mr-1.5 text-slate-400">P{row.position}</span>{driverName(drivers,row.driver_id)}</div>
        <div className="text-[9px] font-black tracking-[0.14em] text-amber-200">
          {row.retired?`DNF · ${String(row.retirement_reason||"retired").replaceAll("_"," ").toUpperCase()}`
            :row.drive_through_active?"DRIVE-THROUGH"
            :inPit?`PIT · ${String(row.pit_state?.phase||"").replaceAll("_"," ").toUpperCase()}`
            :`LAP ${finite(row.lap,1)}${finite(row.pit_count,0)?` · ${row.pit_count} STOP${row.pit_count>1?"S":""}`:""}`}
        </div>
      </div>
      <div className="text-right font-mono text-[10px] text-slate-400">
        <div>Ahead <span className="text-slate-100">{row.position===1?"LEAD":gapText(row.interval_ms,row.laps_behind)}</span></div>
        <div>Behind <span className="text-slate-100">{behind?gapText(behind.interval_ms,behind.laps_behind):"—"}</span></div>
      </div>
    </div>
    <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_104px] items-center gap-2">
      <TyreGauge tyre={row.tyre}/>
      <StatBar label="Fuel" value={fuel==null?0:Math.min(100,fuel/1.6)} text={fuel==null?"—":`${fuel.toFixed(1)}kg/${lapsLeft}L`} tone="bg-sky-400"/>
    </div>
    {penaltyNote.length?<div className="mt-1 text-[9px] font-bold text-amber-300">Stewards: {penaltyNote.join(" · ")}</div>:null}
    {damaged?<div className="mt-1 text-[9px] font-bold text-rose-300">Damage: {row.damaged_components.join(", ").replaceAll("_"," ")}{finite(row.damage_pace_loss_s_per_lap,0)>0?` (−${Number(row.damage_pace_loss_s_per_lap).toFixed(1)}s/lap)`:""}</div>:null}
    <Row label="Pace">{PACE.map(([id,label])=><Chip key={id} disabled={disabled} active={String(row.current_pace||"balanced")===id}
      onClick={()=>send({type:"pace",paceMode:id})}>{label}</Chip>)}</Row>
    <Row label="Engine">{ENGINE.map(([id,label])=><Chip key={id} tone={id==="push"?"rose":"amber"} disabled={disabled} active={String(row.engine_mode||"normal")===id}
      onClick={()=>send({type:"engine",engineMode:id})}>{label}</Chip>)}</Row>
    <Row label="Fight">{FIGHT.map(([id,label])=><Chip key={id} disabled={disabled} active={String(row.battle_mode||"normal")===id}
      onClick={()=>send({type:"overtake",battleMode:id})}>{label}</Chip>)}
      {teammate?<Chip tone="cyan" disabled={disabled} active={Boolean(row.hold_position)}
        title="Team order: hold positions with your team-mate"
        onClick={()=>send({type:"team_order",teamOrder:row.hold_position?"release":"hold"})}>Hold</Chip>:null}
    </Row>
    <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-white/10 pt-1.5">
      {pitCall?<>
        <span className="text-[9px] font-black uppercase tracking-[0.1em] text-cyan-200">Boxing{finite(pitCall.lap,null)!=null?` lap ${pitCall.lap}`:""}</span>
        <span className="flex-1"/>
        <ActionButton disabled={disabled} onClick={withdraw}>Stay out</ActionButton>
      </>:<>
        <span className="w-12 text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">Pit</span>
        {tyreOptions.map((option)=><button key={option.tyre_id} type="button" disabled={disabled||inPit}
          onClick={()=>setBoxTyre((value)=>value===option.tyre_id?null:option.tyre_id)} title={option.compound||option.tyre_id}
          className={"rounded-full p-0.5 disabled:opacity-35 "+(boxTyre===option.tyre_id?"bg-amber-300":"hover:bg-white/10")}>
          <TyreDot tyre={option} size={17}/>
        </button>)}
        {damaged?<Chip disabled={disabled||inPit} active={repair} onClick={()=>setRepair((value)=>!value)}>Repair</Chip>:null}
        <span className="flex-1"/>
        <ActionButton tone="cyan" disabled={disabled||inPit||(!boxTyre&&!repair)} onClick={box}
          title="Pick tyres (and/or repair), then box at the end of this lap">Box</ActionButton>
      </>}
    </div>
  </HudPanel>;
}
