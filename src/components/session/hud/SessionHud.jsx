// src/components/session/hud/SessionHud.jsx
// Shared broadcast-style frame for live sessions (practice, qualifying, race):
// the track fills the frame; the timing tower, conditions, driver cards and
// playback / camera bar float over it. Session screens supply the contents.

import React,{useEffect,useLayoutEffect,useRef,useState}from "react";

const LABEL_STORAGE_KEY="f1ml.hudLabels";
const LABEL_MODES=[["auto","Auto"],["all","All"],["mine","Mine"],["none","Off"]];
const CAMERA_MODES=[["fit","Fit"],["follow","Follow"],["battle","Battle"],["auto","Auto"]];

export const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};

export function formatLap(ms){
  const value=finite(ms,null);
  if(value==null)return "—";
  const minutes=Math.floor(value/60000);
  const seconds=(value-minutes*60000)/1000;
  return minutes>0?`${minutes}:${seconds.toFixed(3).padStart(6,"0")}`:seconds.toFixed(3);
}

export function formatGapMs(ms,{plus=true}={}){
  const value=finite(ms,null);
  if(value==null)return "";
  if(value<=0)return "";
  return `${plus?"+":""}${(value/1000).toFixed(3)}`;
}

export function formatClock(ms){
  const total=Math.ceil(Math.max(0,finite(ms,0))/1000);
  return `${Math.floor(total/60)}:${String(total%60).padStart(2,"0")}`;
}

function readLabelMode(){
  try{
    const value=window.localStorage.getItem(LABEL_STORAGE_KEY);
    return LABEL_MODES.some(([id])=>id===value)?value:"auto";
  }catch{return "auto";}
}

function useElementHeight(ref){
  const [height,setHeight]=useState(0);
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!node)return undefined;
    const update=()=>setHeight(node.offsetHeight||0);
    update();
    if(typeof ResizeObserver==="undefined")return undefined;
    const observer=new ResizeObserver(update);
    observer.observe(node);
    return ()=>observer.disconnect();
  },[ref]);
  return height;
}

export function HudPanel({className="",children,...rest}){
  return <div {...rest} className={"pointer-events-auto rounded-lg border border-white/10 bg-[#0a0f16]/90 shadow-xl backdrop-blur-sm "+className}>{children}</div>;
}

export function Chip({active,onClick,disabled,children,tone="amber",title}){
  const on={amber:"bg-amber-300 text-black",cyan:"bg-cyan-300 text-black",rose:"bg-rose-400 text-black",white:"bg-white text-black"}[tone]||"bg-amber-300 text-black";
  return <button type="button" title={title} disabled={disabled} onClick={onClick}
    className={"rounded px-1.5 py-0.5 text-[9px] font-black uppercase tracking-[0.04em] transition disabled:opacity-35 "+(active?on:"bg-white/[0.07] text-slate-300 hover:bg-white/[0.14]")}>
    {children}
  </button>;
}

export function ActionButton({onClick,disabled,children,tone="slate",title}){
  const cls={
    green:"bg-emerald-400 text-black hover:bg-emerald-300",
    rose:"bg-rose-500/85 text-white hover:bg-rose-500",
    cyan:"bg-cyan-300 text-black hover:bg-cyan-200",
    white:"bg-slate-100 text-slate-950 hover:bg-white",
    slate:"bg-white/[0.12] text-slate-100 hover:bg-white/20",
  }[tone];
  return <button type="button" title={title} disabled={disabled} onClick={onClick}
    className={"rounded px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.06em] transition disabled:opacity-30 "+cls}>{children}</button>;
}

/** A labelled 0–100 bar. */
export function StatBar({label,value,text,tone="bg-emerald-400",title}){
  const pct=Math.max(0,Math.min(100,finite(value,0)));
  return <div title={title} className="min-w-0">
    <div className="flex items-baseline justify-between gap-1 text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">
      <span className="truncate">{label}</span><span className="font-mono text-[10px] normal-case tracking-normal text-slate-200">{text??`${Math.round(pct)}`}</span>
    </div>
    <div className="mt-0.5 h-1.5 overflow-hidden rounded-sm bg-white/10"><div className={"h-full "+tone} style={{width:`${pct}%`}}/></div>
  </div>;
}

const COMPOUND_STYLE=[
  [/soft|super|ultra|hyper|qual/i,"#ef4444","S"],
  [/medium/i,"#facc15","M"],
  [/hard/i,"#f1f5f9","H"],
  [/inter/i,"#22c55e","I"],
  [/wet|rain/i,"#3b82f6","W"],
];

export function compoundStyle(tyre){
  const name=String(tyre?.compound||tyre?.compound_name||tyre?.tyre_id||"");
  for(const [pattern,color,letter] of COMPOUND_STYLE)if(pattern.test(name))return {color,letter,name};
  const category=String(tyre?.category||"dry").toLowerCase();
  if(category==="wet")return {color:"#3b82f6",letter:"W",name};
  if(category==="intermediate")return {color:"#22c55e",letter:"I",name};
  return {color:"#cbd5e1",letter:(name[0]||"D").toUpperCase(),name};
}

export function TyreDot({tyre,size=16}){
  const style=compoundStyle(tyre);
  return <span title={style.name||"Tyre"} className="inline-flex shrink-0 items-center justify-center rounded-full font-black text-black"
    style={{width:size,height:size,fontSize:size*.55,background:"#0b0d10",boxShadow:`inset 0 0 0 ${Math.max(2,size*.16)}px ${style.color}`,color:style.color}}>{style.letter}</span>;
}

/** Tyre condition and temperature against the compound's working window. */
export function TyreGauge({tyre}){
  if(!tyre)return <StatBar label="Tyres" value={0} text="—"/>;
  const condition=finite(tyre.condition,100);
  const temp=finite(tyre.temperature_c,null);
  const optimum=finite(tyre.optimal_temperature_c,null);
  let tempTone="text-emerald-300",tempText=temp==null?"—":`${Math.round(temp)}°`;
  if(temp!=null&&optimum!=null){
    if(temp<optimum-15)tempTone="text-sky-300";
    else if(temp>optimum+12)tempTone="text-rose-300";
  }
  return <div className="flex min-w-0 items-center gap-2">
    <TyreDot tyre={tyre} size={22}/>
    <div className="min-w-0 flex-1">
      <StatBar label={`${compoundStyle(tyre).name||"Tyres"}${finite(tyre.age_laps,null)!=null?` · ${Math.round(tyre.age_laps)}L`:""}`} value={condition}
        text={`${Math.round(condition)}%`} tone={condition>60?"bg-emerald-400":condition>35?"bg-amber-300":"bg-rose-400"}/>
    </div>
    <span className={"font-mono text-[10px] "+tempTone} title="Tyre temperature">{tempText}</span>
  </div>;
}

/** Timing tower with switchable columns. `modes`: [{id,label,head,cells(row)}]. */
export function HudTower({title,subtitle,modes,mode,onMode,rows,selectedKey,onSelect,cutoff=null,footer=null}){
  const active=modes.find((row)=>row.id===mode)||modes[0];
  return <HudPanel className="flex max-h-full min-h-0 w-[296px] flex-col overflow-hidden">
    <div className="flex items-center justify-between gap-2 border-b border-white/10 bg-black/40 px-2.5 py-1.5">
      <div className="min-w-0 text-[11px] font-black uppercase tracking-[0.14em] text-slate-100">{title}</div>
      <div className="shrink-0 font-mono text-[11px] font-bold text-slate-200">{subtitle}</div>
    </div>
    {modes.length>1?<div className="flex gap-0.5 border-b border-white/10 px-1.5 py-1">
      {modes.map((row)=><Chip key={row.id} active={row.id===active.id} tone="white" onClick={()=>onMode(row.id)}>{row.label}</Chip>)}
    </div>:null}
    <div className="min-h-0 flex-1 overflow-y-auto">
      <table className="w-full text-[10.5px]">
        <tbody>
          {rows.map((row,index)=>{
            const selected=selectedKey!=null&&row.key===selectedKey;
            return <tr key={row.key} onClick={()=>onSelect?.(row)}
              className={"cursor-pointer border-t "+(cutoff!=null&&index===cutoff?"border-t-rose-500/80 ":"border-t-white/[0.04] ")+(selected?"bg-white/15 ":row.mine?"bg-cyan-400/[0.09] ":"hover:bg-white/[0.05] ")}>
              <td className="w-6 py-[3px] pl-2 pr-1 text-right font-mono text-slate-400">{row.position}</td>
              <td className="w-1.5 py-[3px]"><span className="block h-3 w-1 rounded-sm" style={{background:row.color||"#94a3b8"}}/></td>
              <td className={"py-[3px] pl-1.5 font-black tracking-[0.04em] "+(row.mine?"text-cyan-200":row.muted?"text-slate-500":"text-slate-100")}>{row.code}</td>
              {active.cells(row).map((cell,cellIndex)=><td key={cellIndex} className={"py-[3px] pr-2 text-right font-mono "+(cell.cls||"text-slate-300")}>{cell.text}</td>)}
            </tr>;
          })}
        </tbody>
      </table>
    </div>
    {footer}
  </HudPanel>;
}

/** Conditions block: label/value pairs and optional extra content. */
export function HudConditions({title,items,children}){
  return <HudPanel className="w-[256px] overflow-hidden">
    <div className="border-b border-white/10 bg-black/40 px-2.5 py-1.5 text-[10px] font-black uppercase tracking-[0.14em] text-slate-200">{title}</div>
    <div className="grid grid-cols-2 gap-x-3 gap-y-1 px-2.5 py-2">
      {items.map(([label,value,cls])=><div key={label} className="flex items-baseline justify-between gap-1">
        <span className="text-[8px] font-black uppercase tracking-[0.1em] text-slate-500">{label}</span>
        <span className={"font-mono text-[10px] "+(cls||"text-slate-200")}>{value}</span>
      </div>)}
    </div>
    {children}
  </HudPanel>;
}

export function CameraBar({api,mode,labelMode,onLabelMode,extra=null}){
  return <HudPanel className="flex flex-wrap items-center justify-center gap-1 px-1.5 py-1">
    <span className="px-1 text-[8px] font-black uppercase tracking-[0.12em] text-slate-500">Camera</span>
    {CAMERA_MODES.map(([id,label])=><Chip key={id} tone={id==="auto"?"amber":"cyan"} active={mode===id} onClick={()=>api.current?.setMode(id)}>{label}</Chip>)}
    <Chip onClick={()=>api.current?.zoomBy(1/1.25)}>−</Chip>
    <Chip onClick={()=>api.current?.zoomBy(1.25)}>+</Chip>
    <span className="ml-1 px-1 text-[8px] font-black uppercase tracking-[0.12em] text-slate-500">Labels</span>
    {LABEL_MODES.map(([id,label])=><Chip key={id} tone="white" active={labelMode===id} onClick={()=>onLabelMode(id)}>{label}</Chip>)}
    {extra}
  </HudPanel>;
}

/**
 * The frame. `renderViewport(hudProps)` must render a CanvasTrackViewport
 * with the props it is given (camera API, fit insets, labels, mini-map).
 */
export function SessionHud({
  className="h-[calc(100vh-6.5rem)] min-h-[620px]",
  renderViewport,
  tower,
  conditions,
  drawer=null,
  leftCard=null,
  rightCard=null,
  centre=null,
  cameraExtra=null,
}){
  const cameraApiRef=useRef(null);
  const [cameraMode,setCameraMode]=useState("fit");
  const [labelMode,setLabelMode]=useState(readLabelMode);
  const changeLabels=(value)=>{
    setLabelMode(value);
    try{window.localStorage.setItem(LABEL_STORAGE_KEY,value);}catch{/* storage unavailable */}
  };
  const bottomRef=useRef(null);
  const conditionsRef=useRef(null);
  const bottomHeight=useElementHeight(bottomRef);
  const conditionsHeight=useElementHeight(conditionsRef);
  const [wide,setWide]=useState(()=>typeof window==="undefined"||window.innerWidth>=1100);
  useEffect(()=>{
    const onResize=()=>setWide(window.innerWidth>=1100);
    window.addEventListener("resize",onResize);
    return ()=>window.removeEventListener("resize",onResize);
  },[]);

  const hudProps={
    chrome:false,
    cameraApiRef,
    onCameraModeChange:setCameraMode,
    labelMode,
    fitInsets:wide?{left:312,right:272,top:40,bottom:bottomHeight+16}:{bottom:bottomHeight+16},
    minimap:drawer?{corner:"none"}:{corner:"top-right",offset:conditionsHeight+20},
  };

  return <div className={"relative overflow-hidden rounded-xl border border-white/10 bg-[#0b1017] "+className}>
    <div className="absolute inset-0 grid">{renderViewport(hudProps)}</div>
    <div className="pointer-events-none absolute inset-0 z-30 grid grid-rows-[minmax(0,1fr)_auto] gap-2 p-2">
      <div className="flex min-h-0 items-start justify-between gap-2">
        <div className="flex h-full min-h-0 flex-col">{tower}</div>
        <div className="flex h-full min-h-0 flex-col items-end gap-2">
          <div ref={conditionsRef}>{conditions}</div>
          {drawer?<div className="min-h-0 overflow-y-auto">{drawer}</div>:null}
        </div>
      </div>
      <div ref={bottomRef} className="flex items-end justify-between gap-2">
        <div className="w-[min(440px,36%)] min-w-0 shrink-0">{leftCard}</div>
        <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
          {centre}
          <CameraBar api={cameraApiRef} mode={cameraMode} labelMode={labelMode} onLabelMode={changeLabels} extra={cameraExtra}/>
        </div>
        <div className="w-[min(440px,36%)] min-w-0 shrink-0">{rightCard}</div>
      </div>
    </div>
  </div>;
}

/** Playback controls for timed sessions. */
export function PlaybackBar({playing,onToggle,speed,speeds,onSpeed,simulating,onSimulate,finished,children}){
  return <HudPanel className="flex flex-wrap items-center justify-center gap-1 px-1.5 py-1">
    {!finished?<>
      <ActionButton tone="white" disabled={simulating} onClick={onToggle}>{playing?"❚❚ Pause":"▶ Play"}</ActionButton>
      {speeds.map((value)=><Chip key={value} tone="cyan" active={speed===value} onClick={()=>onSpeed(value)}>{value}x</Chip>)}
      <ActionButton disabled={simulating} onClick={onSimulate}>{simulating?"Simulating…":"Sim to flag"}</ActionButton>
    </>:null}
    {children}
  </HudPanel>;
}
