// src/pages/raceWeekend/format.jsx
// Formatting helpers and small presentational pieces shared by the Race
// Weekend page and its panels.
import React from "react";
import { RACE_PACE_MODES } from "../../engine/RaceStrategyEngine.js";
import { raceEventRequiresPause } from "../../domain/racePlayback.js";
import { DriverPortrait, TeamLogo } from "../../components/entity/EntityVisuals.jsx";
import { Activity, Car, Cloud, CloudLightning, CloudRain, CloudSun, CircleDot, Droplets, Flag, Gauge, Sun, Wind, Wrench } from "lucide-react";

export const LegacyTrack2DView=React.lazy(()=>import("../../components/race/Track2DView.jsx"));

export const STEPS=[
  ["practice","Practice"],
  ["qualifying","Qualifying"],
  ["grid","Grid"],
  ["race","Race"],
  ["results","Results"],
];

export function collectionRows(value){
  if(Array.isArray(value))return value;
  if(!value||typeof value!=="object")return [];
  for(const key of ["rows","items","entries","classification","results","grid"]){
    if(value[key]!=null){
      const nested=collectionRows(value[key]);
      if(nested.length||Array.isArray(value[key]))return nested;
    }
  }
  return Object.values(value).filter((row)=>row&&typeof row==="object"&&!Array.isArray(row));
}

export function phaseIndex(phase){
  if(phase==="practice"||phase==="practice_complete")return 0;
  if(phase==="qualifying"||phase==="qualifying_wait")return 1;
  if(phase==="grid_ready")return 2;
  if(phase==="race")return 3;
  if(phase==="results"||phase==="completed")return 4;
  return 0;
}
export function driverId(row){return String(row?.driver_id??row?.id??"");}
export function driverObject(drivers,id){
  return (drivers||[]).find((row)=>driverId(row)===String(id))||null;
}
export function driverName(drivers,id){
  const d=(drivers||[]).find((row)=>driverId(row)===String(id));
  return d?.display_name||d?.name||`${d?.first_name??""} ${d?.last_name??""}`.trim()||String(id||"—");
}
export function teamName(teams,id){
  const t=(teams||[]).find((row)=>String(row?.team_id??row?.id??"")===String(id));
  return t?.team_name||t?.name||String(id||"—");
}
export function tyreName(tyres,id){
  const tyre=(tyres||[]).find((row)=>String(row?.tyre_id??row?.id??"")===String(id??""));
  return tyre?.compound_name||String(id||"—");
}
export function currentFatigue(gs,id){
  const direct=gs?.driverAttributes?.[String(id)];
  if(direct&&Number.isFinite(Number(direct.fatigue)))return Number(direct.fatigue);
  const digits=String(id??"").match(/(\d+)/)?.[1]?.padStart(4,"0");
  return Number(gs?.driverAttributes?.[digits]?.fatigue||0);
}
export function formatLapTime(ms){
  const n=Number(ms);
  if(!Number.isFinite(n)||n<=0)return "—";
  const minutes=Math.floor(n/60000);
  const seconds=(n-minutes*60000)/1000;
  return `${minutes}:${seconds.toFixed(3).padStart(6,"0")}`;
}
export function formatGap(ms,bestMs){
  const n=Number(ms);
  const best=Number(bestMs);
  if(!Number.isFinite(n)||!Number.isFinite(best)||n<=0||best<=0)return "—";
  const delta=n-best;
  return delta<=0.5?"—":`+${(delta/1000).toFixed(3)}`;
}
export function formatRaceTime(ms){
  const n=Number(ms);
  if(!Number.isFinite(n)||n<=0)return "—";
  const hours=Math.floor(n/3600000);
  const minutes=Math.floor((n-hours*3600000)/60000);
  const seconds=(n-hours*3600000-minutes*60000)/1000;
  return hours>0
    ?`${hours}:${String(minutes).padStart(2,"0")}:${seconds.toFixed(3).padStart(6,"0")}`
    :`${minutes}:${seconds.toFixed(3).padStart(6,"0")}`;
}
export function formatInterval(ms,{leader=false}={}){
  if(leader)return "LEADER";
  if(ms==null||ms==="")return "—";
  const n=Number(ms);
  if(!Number.isFinite(n)||n<0)return "—";
  return "+"+(n/1000).toFixed(3);
}
export function formatOfficialRaceGap(row){
  const laps=Number(row?.laps_behind);
  if(Number.isFinite(laps)&&laps>0)return `+${laps} Lap${laps===1?"":"s"}`;
  return formatInterval(row?.gap_to_winner_ms);
}
export function formatLiveRaceLeaderGap(row){
  const laps=Number(row?.laps_behind);
  if(Number.isFinite(laps)&&laps>0)return `+${laps} Lap${laps===1?"":"s"}`;
  return formatInterval(row?.gap_to_leader_ms);
}
export function positionDelta(value){
  const n=Number(value)||0;
  if(n>0)return "▲ "+n;
  if(n<0)return "▼ "+Math.abs(n);
  return "—";
}
export function pitWindowLabel(window){
  if(!window)return "Stay out";
  if(Number(window.from_lap)===Number(window.to_lap))return "L"+window.from_lap;
  return "L"+window.from_lap+"–"+window.to_lap;
}
export function strategyReasonLabel(reason){
  return {
    player_call:"Team call",
    weather:"Weather change",
    neutralisation_window:"Neutralisation window",
    planned:"Planned stop",
    mandatory_compound:"Mandatory compound",
    degradation_value:"Strategic degradation",
    degradation:"Tyre degradation",
    tyre_safety:"Tyre safety",
    fuel:"Fuel",
  }[String(reason||"")]||String(reason||"Strategy").replaceAll("_"," ");
}
export function paceLabel(mode){
  return RACE_PACE_MODES?.[String(mode)]?.label||String(mode||"Balanced").replaceAll("_"," ");
}
export function signedLapDelta(ms){
  const n=Number(ms);
  if(!Number.isFinite(n))return "—";
  if(Math.abs(n)<1)return "±0.000";
  return (n>0?"+":"−")+(Math.abs(n)/1000).toFixed(3);
}
export function lapDeltaTone(ms){
  const n=Number(ms);
  if(!Number.isFinite(n)||Math.abs(n)<1)return "text-slate-500";
  return n<0?"text-emerald-400":"text-rose-400";
}
export function fatigueTone(value){
  const n=Number(value)||0;
  if(n<=25)return "text-emerald-300 bg-emerald-500/10 border-emerald-500/20";
  if(n<=55)return "text-amber-300 bg-amber-500/10 border-amber-500/20";
  if(n<=75)return "text-orange-300 bg-orange-500/10 border-orange-500/20";
  return "text-rose-300 bg-rose-500/10 border-rose-500/20";
}
export function wearTone(multiplier){
  const n=Number(multiplier)||1;
  if(n<=0.85)return "text-emerald-300 bg-emerald-500/10 border-emerald-500/20";
  if(n<=1.05)return "text-slate-200 bg-white/[0.04] border-white/10";
  if(n<=1.20)return "text-amber-300 bg-amber-500/10 border-amber-500/20";
  return "text-rose-300 bg-rose-500/10 border-rose-500/20";
}
export function conditionTone(value){
  const n=Number(value);
  if(!Number.isFinite(n))return "text-slate-400 bg-white/[0.04]";
  if(n>=70)return "text-emerald-300 bg-emerald-500/10";
  if(n>=40)return "text-amber-300 bg-amber-500/10";
  if(n>=20)return "text-orange-300 bg-orange-500/10";
  return "text-rose-300 bg-rose-500/15";
}
export function paceTone(mode){
  const key=String(mode||"balanced");
  if(key==="attack")return "text-rose-300 bg-rose-500/10";
  if(key==="conserve")return "text-cyan-300 bg-cyan-500/10";
  return "text-slate-200 bg-white/[0.04]";
}
export function temperatureTone(value){
  const n=Number(value);
  if(!Number.isFinite(n))return "text-slate-400";
  if(n<75)return "text-cyan-300";
  if(n<=105)return "text-emerald-300";
  if(n<=120)return "text-amber-300";
  return "text-rose-300";
}
export function tyreVisual(compound){
  const key=String(compound||"").toLowerCase();
  if(key.includes("inter"))return {label:"I",ring:"#39ff14",code:"INTER"};
  if(key.includes("wet"))return {label:"W",ring:"#18a8ff",code:"WET"};
  if(key.includes("option")||key.includes("soft"))return {label:"S",ring:"#ff3030",code:"SOFT"};
  if(key.includes("medium"))return {label:"M",ring:"#ffd800",code:"MEDIUM"};
  if(key.includes("prime")||key.includes("hard"))return {label:"H",ring:"#f5f7fa",code:"HARD"};
  const cMatch=key.match(/(?:^|\\b)c([1-5])(?:\\b|$)/);
  if(cMatch){
    const number=Number(cMatch[1]);
    return {
      label:`C${number}`,
      ring:number<=2?"#f5f7fa":number===3?"#ffd800":"#ff3030",
      code:`C${number}`,
    };
  }
  return {label:"T",ring:"#94a3b8",code:String(compound||"TYRE").toUpperCase()};
}
export function TyreCompoundIcon({compound,size=24,title=null,className=""}){
  const visual=tyreVisual(compound);
  return <span
    title={title||String(compound||"Tyre")}
    aria-label={String(compound||"Tyre")}
    className={"relative inline-flex shrink-0 items-center justify-center rounded-full bg-[#07090d] shadow-inner "+className}
    style={{width:size,height:size,border:`${Math.max(2,Math.round(size*0.105))}px solid ${visual.ring}`,boxShadow:"inset 0 0 0 2px rgba(255,255,255,.07), 0 0 0 1px rgba(0,0,0,.8)"}}
  >
    <span className="absolute rounded-full border border-slate-500/70 bg-gradient-to-br from-slate-300 via-slate-500 to-slate-800" style={{width:Math.round(size*.48),height:Math.round(size*.48)}}/>
    <span className="relative z-10 rounded-full bg-[#11151b] px-0.5 text-center font-black leading-none" style={{fontSize:Math.max(6,Math.round(size*.23)),color:visual.ring}}>{visual.label}</span>
  </span>;
}
export function formatTyreAge(age){
  const n=Number(age);
  return Number.isFinite(n)?Math.max(0,Math.floor(n)):"—";
}
export function TyreCompoundBadge({compound,age=null,compact=false}){
  return <span className="inline-flex items-center gap-1.5">
    <TyreCompoundIcon compound={compound} size={compact?22:26}/>
    <span className="font-bold">{compound||"—"}{age!=null?` ${formatTyreAge(age)}L`:""}</span>
  </span>;
}

export function tyreTone(compound){
  const key=String(compound||"").toLowerCase();
  if(key.includes("soft"))return "bg-rose-500 text-white";
  if(key.includes("medium"))return "bg-amber-400 text-slate-950";
  if(key.includes("hard"))return "bg-slate-100 text-slate-950";
  if(key.includes("inter"))return "bg-emerald-500 text-white";
  if(key.includes("wet"))return "bg-blue-500 text-white";
  return "bg-slate-600 text-white";
}
export function programmeIntensity(programme){
  const fatigue=Number(programme?.fatigue)||0;
  if(fatigue<=5)return {label:"Light",tone:"text-emerald-300"};
  if(fatigue<=8)return {label:"Standard",tone:"text-slate-200"};
  return {label:"Heavy",tone:"text-amber-300"};
}
export function signedValue(value,digits=2){
  const n=Number(value)||0;
  return (n>=0?"+":"")+n.toFixed(digits);
}
export function forecastTimingLabel(forecast,totalLaps){
  const timing=forecast?.timing;
  const total=Math.max(1,Number(totalLaps)||1);
  if(!timing)return "Timing uncertainty unavailable";
  if(Number.isFinite(Number(timing.window_low_pct))&&Number.isFinite(Number(timing.window_high_pct))){
    const low=Math.max(1,Math.round(Number(timing.window_low_pct)*total));
    const high=Math.max(low,Math.round(Number(timing.window_high_pct)*total));
    return timing.mode==="rain_easing"
      ?"Rain may ease around L"+low+"–L"+high
      :"Weather transition window L"+low+"–L"+high;
  }
  if(Number.isFinite(Number(timing.horizon_pct))){
    const horizon=Math.max(1,Math.round(Number(timing.horizon_pct)*total));
    return "Forecast horizon ~"+horizon+" laps";
  }
  return String(timing.mode||"forecast").replaceAll("_"," ");
}
export function impactDescriptor(value){
  const n=Number(value)||0;
  if(n>=2)return {label:"Strong performance gain",short:"Strong gain",tone:"text-emerald-300 bg-emerald-500/10 border-emerald-500/20"};
  if(n>=1)return {label:"Useful performance gain",short:"Useful gain",tone:"text-emerald-300 bg-emerald-500/10 border-emerald-500/20"};
  if(n>=0.35)return {label:"Small performance gain",short:"Small gain",tone:"text-sky-300 bg-sky-500/10 border-sky-500/20"};
  if(n>-0.35)return {label:"No meaningful pace change",short:"Neutral",tone:"text-slate-300 bg-white/[0.04] border-white/10"};
  if(n>-1)return {label:"Small performance loss",short:"Small loss",tone:"text-amber-300 bg-amber-500/10 border-amber-500/20"};
  return {label:"Clear performance loss",short:"Clear loss",tone:"text-rose-300 bg-rose-500/10 border-rose-500/20"};
}
export function weatherStateLabel(state){
  const key=String(state||"UNKNOWN").toUpperCase();
  return {
    SUNNY:"Sunny",CLOUDY:"Cloudy",WINDY:"Windy",DRYING:"Drying",
    DRIZZLE_DRYING:"Drying drizzle",WETTING:"Rain arriving",LIGHT_RAIN:"Light rain",
    HEAVY_RAIN:"Heavy rain",STORM:"Storm",
  }[key]||key.replaceAll("_"," ");
}
export function WeatherStateIcon({state,className="h-5 w-5"}){
  const key=String(state||"").toUpperCase();
  if(key==="SUNNY")return <Sun className={className}/>;
  if(key==="CLOUDY")return <Cloud className={className}/>;
  if(key==="WINDY")return <Wind className={className}/>;
  if(key==="DRYING")return <CloudSun className={className}/>;
  if(key==="STORM")return <CloudLightning className={className}/>;
  if(["WETTING","LIGHT_RAIN","HEAVY_RAIN","DRIZZLE_DRYING"].includes(key))return <CloudRain className={className}/>;
  return <CloudSun className={className}/>;
}
export function forecastRaceWindows(forecast,totalLaps){
  const total=Math.max(1,Math.round(Number(totalLaps)||1));
  const timing=forecast?.timing||{};
  const state=String(forecast?.predicted_state||"UNKNOWN").toUpperCase();
  const low=Number.isFinite(Number(timing.window_low_pct))
    ?Math.max(1,Math.round(Number(timing.window_low_pct)*total)):null;
  const high=Number.isFinite(Number(timing.window_high_pct))
    ?Math.max(low||1,Math.round(Number(timing.window_high_pct)*total)):null;
  if(low&&high&&timing.mode==="rain_arrival"){
    return [
      {from:1,to:Math.max(1,low-1),state:"DRYING",label:"Mostly dry"},
      {from:low,to:high,state:"WETTING",label:"Rain arrival window"},
      {from:Math.min(total,high+1),to:total,state:state==="WETTING"?"LIGHT_RAIN":state,label:"Rain risk"},
    ].filter((row)=>row.from<=row.to);
  }
  if(low&&high&&timing.mode==="rain_easing"){
    return [
      {from:1,to:Math.max(1,low-1),state:"LIGHT_RAIN",label:"Wet phase"},
      {from:low,to:high,state:"DRYING",label:"Drying window"},
      {from:Math.min(total,high+1),to:total,state:"DRYING",label:"Improving"},
    ].filter((row)=>row.from<=row.to);
  }
  const cuts=[1,Math.floor(total*0.25)+1,Math.floor(total*0.50)+1,Math.floor(total*0.75)+1,total+1];
  return [0,1,2,3].map((index)=>({
    from:cuts[index],to:Math.max(cuts[index],cuts[index+1]-1),state,
    label:weatherStateLabel(state),
  })).filter((row)=>row.from<=total).map((row)=>({...row,to:Math.min(total,row.to)}));
}
export function indexDescriptor(value,{inverse=false}={}){
  const n=Math.max(0,Math.min(100,Number(value)||0));
  const level=n<30?"Low":n<55?"Moderate":n<75?"High":"Very high";
  const tone=n<30?"text-emerald-300":n<55?"text-slate-200":n<75?"text-amber-300":"text-rose-300";
  return {level,tone,inverse};
}
export function liveEventText(event,drivers,tyres=[]){
  const name=event?.driver_id?driverName(drivers,event.driver_id):null;
  if(event?.type==="command"&&name){
    if(event?.command?.type==="pace"){
      const instruction={
        attack:"push",
        conserve:"conserve tyres",
        balanced:"maintain balanced pace",
      }[String(event.command.pace_mode||"balanced")]||String(event.command.pace_mode||"balanced").replaceAll("_"," ");
      return `${name} was told to ${instruction}.`;
    }
    if(event?.command?.type==="pit"){
      const actions=[];
      if(event.command.tyre_change!==false)actions.push(`${tyreName(tyres,event.command.tyre_id)} tyres`);
      if(event.command.repair_components?.length)actions.push(`repairs: ${event.command.repair_components.map((component)=>String(component).replaceAll("_"," ")).join(", ")}`);
      if(event.command.refuel)actions.push("refuelling");
      return `${name} was told to pit next lap for ${actions.join(" + ")}.`;
    }
  }
  if(event?.type==="pit"&&name){
    const actions=[];
    if(event?.tyre_changed!==false&&event?.tyre_to){
      const from=event.tyre_from||tyreName(tyres,event.tyre_from_id);
      const to=event.tyre_to||tyreName(tyres,event.tyre_to_id);
      actions.push(`changed from ${from} to ${to} tyres`);
    }else{
      actions.push("kept the current tyres");
    }
    if(event?.repaired_components?.length){
      actions.push(`repaired ${event.repaired_components.map((component)=>String(component).replaceAll("_"," ")).join(", ")}`);
    }
    if(event?.service?.refuel||event?.refuelled)actions.push("refuelled");
    const loss=Number.isFinite(Number(event.total_loss_s))?`${Number(event.total_loss_s).toFixed(1)}s lost`:"pit stop";
    const positions=Number.isFinite(Number(event.position_before))&&Number.isFinite(Number(event.position_after))
      ?`, P${event.position_before} → P${event.position_after}`
      :"";
    return `${name} ${actions.join(" and ")} (${loss}${positions}).`;
  }
  const raw=String(event?.message||event?.type||"");
  if(!name)return raw;
  const id=String(event.driver_id);
  if(raw.startsWith(id+":"))return name+raw.slice(id.length);
  if(raw.startsWith(id+" "))return name+raw.slice(id.length);
  return raw.includes(name)?raw:name+" · "+raw;
}

export function raceEventLabel(event){
  if(event?.display_label)return String(event.display_label);
  if(event?.type==="event_batch")return `${event.events?.length||0} race updates`;
  if(event?.type==="weather_report")return {
    rain_started:"Rain started",
    rain_rising:"Rain intensifying",
    rain_easing:"Rain easing",
    rain_stopped:"Rain stopped",
    standing_water:"Standing water",
    visibility:"Poor visibility",
    drying_track:"Track drying",
  }[String(event?.report_kind||"")]||"Weather report";
  if(event?.type==="pit_service")return "Pit repair complete";
  if(event?.type==="pit")return event?.crew_error?"Pit crew incident":"Pit stop report";
  if(event?.type==="race_control")return String(event?.control_type||"Race control").replaceAll("_"," ");
  if(event?.type==="incident")return "Race incident";
  if(event?.type==="driver_feedback")return "Driver feedback";
  return String(event?.type||"Event").replaceAll("_"," ");
}
export function raceEventTone(event){
  const icon=String(event?.display_icon_key||"");
  const priority=String(event?.display_priority||"");
  if(priority==="critical"||["retirement","failure"].includes(icon)){
    return {border:"border-red-400/20",icon:"text-red-300",bg:"bg-red-500/[0.035]"};
  }
  if(icon==="damage"||icon==="incident"){
    return {border:"border-orange-400/20",icon:"text-orange-300",bg:"bg-orange-500/[0.03]"};
  }
  if(icon==="race_control"){
    return {border:"border-amber-400/20",icon:"text-amber-300",bg:"bg-amber-500/[0.03]"};
  }
  if(icon==="pit"){
    return {border:"border-cyan-400/20",icon:"text-cyan-300",bg:"bg-cyan-500/[0.025]"};
  }
  if(icon==="battle"){
    return {border:"border-emerald-400/15",icon:"text-emerald-300",bg:"bg-emerald-500/[0.02]"};
  }
  if(icon==="weather"){
    return {border:"border-sky-400/20",icon:"text-sky-300",bg:"bg-sky-500/[0.03]"};
  }
  if(icon==="command"||icon==="feedback"){
    return {border:"border-violet-400/20",icon:"text-violet-300",bg:"bg-violet-500/[0.025]"};
  }
  return {border:"border-white/10",icon:"text-slate-400",bg:"bg-transparent"};
}

export function raceEventDamageFacts(event){
  const damage=event?.payload?.damage;
  if(!damage||typeof damage!=="object")return null;
  const overall=Number(damage?.overall_damage_pct);
  const components=Array.isArray(damage?.damaged_components)
    ?damage.damaged_components
    :[];
  if(!Number.isFinite(overall)&&!components.length)return null;
  return {
    overall:Number.isFinite(overall)?Math.round(overall):null,
    components:components.map((component)=>{
      const key=String(component||"");
      const pct=Number(damage?.components?.[key]?.damage_pct);
      return {
        key,
        label:key.replaceAll("_"," "),
        pct:Number.isFinite(pct)?Math.round(pct):null,
      };
    }),
  };
}

export function raceEventIcon(event,className="h-5 w-5"){
  const common={className};
  const presented=String(event?.display_icon_key||"");
  if(presented==="pit")return <Wrench {...common}/>;
  if(presented==="race_control"||presented==="retirement"||presented==="failure")return <Flag {...common}/>;
  if(presented==="incident"||presented==="damage")return <Activity {...common}/>;
  if(presented==="command")return <Gauge {...common}/>;
  if(presented==="battle")return <Car {...common}/>;
  if(event?.type==="pit_service"||event?.type==="pit")return <Wrench {...common}/>;
  if(event?.type==="incident"||String(event?.control_type||"")==="RED_FLAG")return <Flag {...common}/>;
  if(event?.type==="driver_feedback")return <Activity {...common}/>;
  if(event?.type==="weather_report"){
    const kind=String(event?.report_kind||"");
    if(kind==="rain_rising")return <CloudLightning {...common}/>;
    if(kind==="rain_easing")return <CloudSun {...common}/>;
    if(kind==="rain_stopped"||kind==="drying_track")return <Sun {...common}/>;
    if(kind==="standing_water")return <Droplets {...common}/>;
    if(kind==="visibility")return <Wind {...common}/>;
    return <CloudRain {...common}/>;
  }
  if(event?.type==="weather")return <CloudRain {...common}/>;
  return <CircleDot {...common}/>;
}
export function popupWorthyRaceEvent(event,playerTeamId,playerDriverIds=[]){
  return raceEventRequiresPause(event,{playerTeamId,playerDriverIds});
}
export function batchRaceEvents(events,playerTeamId,currentLap,playerDriverIds=[]){
  const popupEvents=(events||[]).filter((event)=>popupWorthyRaceEvent(event,playerTeamId,playerDriverIds));
  if(!popupEvents.length)return null;
  const latestLap=Math.max(...popupEvents.map((event)=>Number(event?.lap)||0));
  if(currentLap&&latestLap<Number(currentLap)-1)return null;
  const sameLap=popupEvents.filter((event)=>Number(event?.lap||0)===latestLap);
  if(sameLap.length===1)return sameLap[0];
  const key=sameLap.map((event)=>String(event?.event_key||[
    event?.type,event?.lap,event?.sector,event?.driver_id,event?.message,
  ].join(":"))).join("|");
  return {
    type:"event_batch",
    lap:latestLap,
    sector:null,
    events:sameLap,
    event_key:`event_batch:${latestLap}:${key}`,
  };
}
export function incidentNoticeText(incident,drivers){
  if(!incident)return "Race control intervention";
  const who=driverName(drivers,incident.driver_id);
  const kind=String(incident.kind||incident.reason||"incident").toLowerCase();
  if(kind==="mechanical"){
    return `${who} — ${String(incident.reason||"mechanical").toLowerCase()} problem`;
  }
  const noun=kind.includes("collision")?"collision":kind.includes("accident")?"accident":"incident";
  const adjective={
    low:"minor",
    medium:"significant",
    high:"heavy",
    critical:"serious",
  }[String(incident.severity||"medium").toLowerCase()]||"significant";
  return String(incident.severity||"").toLowerCase()==="critical"
    ?`Serious ${noun} involving ${who}`
    :`${who} — ${adjective} ${noun}`;
}
export function controlNotice(plan,liveRace,drivers){
  const lap=Number(liveRace?.current_lap)||0;
  const current=String(liveRace?.current_control||"GREEN");
  if(current==="GREEN")return null;
  const period=(plan?.periods||[]).find((row)=>lap>=Number(row?.from_lap)&&lap<=Number(row?.to_lap))
    ||liveRace?.red_flag_period
    ||null;
  const incident=period
    ?(plan?.incidents||[]).find((row)=>
        (period?.driver_id&&String(row?.driver_id)===String(period.driver_id)&&Number(row?.lap)===Number(period?.from_lap))||
        (!period?.driver_id&&Number(row?.lap)===Number(period?.from_lap)&&Number(row?.sector??1)===Number(period?.from_sector??1))
      )||null
    :null;
  const label={
    LOCAL_YELLOW:"YELLOW FLAG",
    SAFETY_CAR:"SAFETY CAR",
    VSC:"VIRTUAL SAFETY CAR",
    RED_FLAG:"RED FLAG",
  }[current]||current.replaceAll("_"," ");
  let reason="Race control intervention";
  if(period?.cause==="weather")reason="Extreme weather conditions";
  else if(incident){
    reason=incidentNoticeText(incident,drivers);
  }else if(period?.cause==="incident")reason="Incident on track";
  else if(period?.cause)reason=String(period.cause).replaceAll("_"," ");
  return {label,reason,type:current,period};
}
export function raceFlagNotice(plan,liveRace,drivers){
  if(String(liveRace?.status||"")==="finished"){
    return {type:"CHEQUERED",label:"CHEQUERED FLAG",subtitle:"RACE FINISHED",reason:"Race distance complete"};
  }
  const current=String(liveRace?.current_control||"GREEN");
  if(current==="GREEN"){
    return {type:"GREEN",label:"GREEN FLAG",subtitle:"TRACK CLEAR",reason:"Racing conditions"};
  }
  const notice=controlNotice(plan,liveRace,drivers)||{type:current,label:current.replaceAll("_"," "),reason:"Race control intervention"};
  const lap=Number(liveRace?.current_lap)||0;
  const safetyCarInThisLap=notice.type==="SAFETY_CAR"&&Number(notice?.period?.to_lap)===lap;
  const subtitle={
    LOCAL_YELLOW:"CAUTION",
    SAFETY_CAR:safetyCarInThisLap?"IN THIS LAP":"DEPLOYED",
    VSC:"VIRTUAL SAFETY CAR",
    RED_FLAG:"SESSION STOPPED",
  }[notice.type]||"RACE CONTROL";
  return {...notice,subtitle};
}
export function RaceFlagBanner({notice}){
  if(!notice)return null;
  const type=String(notice.type||"GREEN");
  const palette={
    GREEN:"border-emerald-400 bg-emerald-950/90 text-emerald-300 shadow-emerald-500/10",
    LOCAL_YELLOW:"border-yellow-300 bg-yellow-950/90 text-yellow-300 shadow-yellow-500/10",
    SAFETY_CAR:"border-yellow-300 bg-[#171500]/95 text-yellow-300 shadow-yellow-500/10",
    VSC:"border-yellow-300 bg-[#171500]/95 text-yellow-300 shadow-yellow-500/10",
    RED_FLAG:"border-red-500 bg-red-950/90 text-red-300 shadow-red-500/10",
    CHEQUERED:"border-slate-200 bg-[#111318]/95 text-white shadow-white/10",
  }[type]||"border-slate-400 bg-slate-950/90 text-slate-100 shadow-black/20";
  const icon=type==="SAFETY_CAR"
    ?<Car className="h-6 w-6"/>
    :type==="CHEQUERED"
      ?<span aria-hidden="true" className="grid h-6 w-6 grid-cols-3 grid-rows-3 overflow-hidden rounded-sm border border-white/40">
          {Array.from({length:9},(_,index)=><span key={index} className={(Math.floor(index/3)+index%3)%2===0?"bg-white":"bg-slate-950"}/>)}
        </span>
      :<Flag className="h-6 w-6 fill-current"/>;
  return <div className={"w-[205px] min-h-[52px] overflow-hidden rounded-lg border shadow-lg "+palette}>
    <div className="flex h-[34px] items-center gap-2 px-2 py-1">
      <div className="flex h-6 w-7 shrink-0 items-center justify-center border-r border-current/30 pr-2">{icon}</div>
      <div className="min-w-0">
        <div className="text-sm font-black italic tracking-wide">{notice.label}</div>
        <div className="text-[10px] font-bold uppercase tracking-[0.16em] opacity-80">{notice.subtitle}</div>
      </div>
    </div>
    <div className="min-h-[18px] border-t border-current/15 px-2 py-1 text-right text-[9px] opacity-75">
      {notice.reason||"Race control"}
    </div>
  </div>;
}
export function controlNoticeTone(type){
  if(type==="RED_FLAG")return "border-red-500/50 bg-red-950/80 text-red-100";
  if(type==="SAFETY_CAR"||type==="VSC")return "border-amber-400/50 bg-amber-500/15 text-amber-100";
  return "border-yellow-400/50 bg-yellow-500/15 text-yellow-100";
}
export function statusClass(status){
  const key=String(status||"").toUpperCase();
  if(["QUALIFIED","ADVANCED","STARTER","CONTINUES","FINISHED"].includes(key))return "bg-emerald-500/15 text-emerald-300";
  if(["DNQ","DNPQ","ELIMINATED","DNF","RETIRED"].includes(key))return "bg-amber-500/15 text-amber-300";
  return "bg-slate-100 text-slate-700";
}
export function sessionStatus(row,session){
  if(row?.status)return String(row.status).toUpperCase();
  if(session?.advance_count)return "ADVANCED";
  return "CONTINUES";
}
export function QualifyingTable({title,rows=[],drivers,teams,session=null,overall=false,cutoff=null,playerTeamId=""}){
  const ordered=rows.slice().sort((a,b)=>Number(a?.position??999)-Number(b?.position??999));
  const times=ordered.map((row)=>Number(row?.best_time_ms??row?.lap_time_ms)).filter((value)=>Number.isFinite(value)&&value>0);
  const best=times.length?Math.min(...times):null;
  const columnCount=ordered.length>16?2:1;
  const groupSize=Math.ceil(ordered.length/columnCount);
  const groups=Array.from({length:columnCount},(_,index)=>({
    rows:ordered.slice(index*groupSize,(index+1)*groupSize),
    offset:index*groupSize,
  })).filter((group)=>group.rows.length);

  const renderGroup=({rows:group,offset})=><div className="overflow-hidden rounded-lg border border-white/10 bg-[#11161f]" key={offset}>
    <table className="w-full text-xs leading-snug">
      <thead className="bg-[#171d27] text-[10px] uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-2 py-1.5 text-right w-8">Pos</th>
          <th className="px-2 py-1.5 text-left">Driver / Team</th>
          <th className="px-2 py-1.5 text-right">Time / Gap</th>
          <th className="px-2 py-1.5 text-right">Status</th>
        </tr>
      </thead>
      <tbody>
        {group.map((row,localIndex)=>{
          const globalIndex=offset+localIndex;
          const time=Number(row?.best_time_ms??row?.lap_time_ms);
          const status=overall?String(row?.status||"").toUpperCase():sessionStatus(row,session);
          const eliminated=["ELIMINATED","DNQ","DNPQ","CUT"].includes(status);
          const atCutoff=Number.isFinite(Number(cutoff))&&globalIndex===Number(cutoff);
          const driver=driverObject(drivers,row.driver_id);
          return <React.Fragment key={row.driver_id||globalIndex}>
            {atCutoff&&<tr className="border-y border-amber-400/30 bg-amber-500/10">
              <td colSpan={4} className="px-2 py-1 text-[9px] font-medium text-amber-300">Cut — first {cutoff} qualify</td>
            </tr>}
            <tr className={"border-t border-white/5 "+(eliminated?"bg-red-950/55 text-red-100":String(row?.team_id||"")===String(playerTeamId)?"bg-amber-500/[0.10] ring-1 ring-inset ring-amber-400/20":"hover:bg-white/[0.025]")}>
              <td className="px-2 py-1.5 text-right font-bold">P{row.position??globalIndex+1}</td>
              <td className="px-2 py-1 min-w-0">
                <div className="flex min-w-0 items-center gap-1.5">
                  <DriverPortrait driver={driver||{display_name:driverName(drivers,row.driver_id)}} size="h-6 w-6" className="shrink-0 ring-white/10"/>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 truncate font-semibold text-slate-100">{String(row?.team_id||"")===String(playerTeamId)?<span className="text-amber-300">●</span>:null}{driverName(drivers,row.driver_id)}</div>
                    <div className="flex min-w-0 items-center gap-1 text-[9px] text-slate-500">
                      <TeamLogo teamId={String(row.team_id||"")} name={teamName(teams,row.team_id)} size="h-3.5 w-3.5" className="shrink-0 p-0"/>
                      <span className="truncate">{teamName(teams,row.team_id)}</span>
                    </div>
                  </div>
                </div>
              </td>
              <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">
                <span>{formatLapTime(time)}</span>
                <span className="ml-1.5 text-[9px] text-slate-600">{formatGap(time,best)}</span>
              </td>
              <td className="px-2 py-1.5 text-right">
                <span className={"rounded px-1.5 py-0.5 text-[9px] "+statusClass(status)}>{status||"—"}</span>
              </td>
            </tr>
          </React.Fragment>;
        })}
      </tbody>
    </table>
  </div>;

  const gridClass=columnCount===3
    ?"grid gap-2 xl:grid-cols-3"
    :columnCount===2
      ?"grid gap-2 xl:grid-cols-2"
      :"grid gap-2";
  return <div className="rounded-xl border border-white/10 bg-[#0f141d] p-2.5">
    {title&&<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="font-medium text-xs">{title}</div>
      <div className="text-[10px] text-slate-500">{ordered.length} drivers · {columnCount} column{columnCount>1?"s":""}</div>
    </div>}
    <div className={gridClass}>{groups.map(renderGroup)}</div>
  </div>;
}

export function formatPracticeClock(seconds){
  const remaining=Math.max(0,Math.floor(Number(seconds)||0));
  return `${String(Math.floor(remaining/60)).padStart(2,"0")}:${String(remaining%60).padStart(2,"0")}`;
}
