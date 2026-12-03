// src/raceview/carMotion.js
// Presentation-only smoothing of canonical car positions between snapshots.
// Same behaviour as the SVG race view: dead-reckoning capped to about one
// snapshot interval, decaying corrections, and cars never visibly reverse.

const DEFAULT_MAX_EXTRAPOLATION_S=.5;

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number(value)||0));

export function carKey(row){return String(row?.car_id||row?.driver_id||"");}

export function renderAnchor(anchor,now){
  if(!anchor)return null;
  const elapsedReal=Math.max(0,(now-anchor.realAtMs)/1000);
  const motionReal=Math.min(elapsedReal,Math.max(.05,finite(anchor.maxExtrapolationS,DEFAULT_MAX_EXTRAPOLATION_S)));
  const canonicalElapsed=motionReal*anchor.playbackSpeed*(anchor.playbackRunning?1:0);
  const absoluteDecay=Math.exp(-elapsedReal/Math.max(.12,anchor.absoluteCorrectionTauS));
  const lateralDecay=Math.exp(-elapsedReal/Math.max(.08,anchor.lateralCorrectionTauS));
  return {
    absoluteDistanceM:anchor.absoluteDistanceM+anchor.speedMs*canonicalElapsed+anchor.absoluteCorrectionM*absoluteDecay,
    lateralOffsetM:anchor.lateralOffsetM+anchor.lateralCorrectionM*lateralDecay,
  };
}

/**
 * Mutable motion state. Call `update(rows, …)` whenever a snapshot arrives
 * and `sample(now)` every frame.
 */
export function createCarMotion(){
  let anchors=new Map();
  let display=new Map();
  const cadence={lastRows:null,lastRealMs:null,emaMs:null,speed:null};

  function update(rows,{playbackRunning=false,playbackSpeed=1,trackLengthM=1}={}){
    const now=performance.now();
    const speed=Math.max(.05,finite(playbackSpeed,1));
    if(cadence.speed!==speed||!playbackRunning){cadence.emaMs=null;cadence.lastRealMs=null;}
    cadence.speed=speed;
    if(rows!==cadence.lastRows&&playbackRunning){
      if(cadence.lastRealMs!=null){
        const interval=now-cadence.lastRealMs;
        if(interval>4&&interval<3000)cadence.emaMs=cadence.emaMs==null?interval:cadence.emaMs*.7+interval*.3;
      }
      cadence.lastRealMs=now;
    }
    cadence.lastRows=rows;
    const maxExtrapolationS=cadence.emaMs==null?DEFAULT_MAX_EXTRAPOLATION_S:clamp(cadence.emaMs*1.35/1000,.12,1.2);
    const lapM=Math.max(1,finite(trackLengthM,1));
    const next=new Map();
    for(const row of Array.isArray(rows)?rows:[]){
      const id=carKey(row);
      if(!id)continue;
      const previousAnchor=anchors.get(id);
      const previousRendered=display.get(id)||(previousAnchor?renderAnchor(previousAnchor,now):null);
      const canonicalAbsolute=finite(row?.absolute_distance_m,0);
      const canonicalLateral=finite(row?.lateral_offset_m,0);
      const correctionAbsolute=previousRendered?previousRendered.absoluteDistanceM-canonicalAbsolute:0;
      const correctionLateral=previousRendered?previousRendered.lateralOffsetM-canonicalLateral:0;
      const reset=Math.abs(correctionAbsolute)>lapM*.2;
      next.set(id,{
        row,
        absoluteDistanceM:canonicalAbsolute,
        lateralOffsetM:canonicalLateral,
        speedMs:Math.max(0,finite(row?.speed_ms,finite(row?.speed_kmh,0)/3.6)),
        realAtMs:now,
        playbackRunning:Boolean(playbackRunning),
        playbackSpeed:speed,
        maxExtrapolationS,
        absoluteCorrectionTauS:speed>=16?.42:speed>=8?.20:.32,
        lateralCorrectionTauS:speed>=16?.14:speed>=8?.16:.20,
        absoluteCorrectionM:reset?0:correctionAbsolute,
        lateralCorrectionM:reset?0:correctionLateral,
      });
    }
    anchors=next;
  }

  /** Returns Map(id → {row, absoluteDistanceM, lateralOffsetM}). */
  function sample(now,{trackLengthM=1}={}){
    const lapM=Math.max(1,finite(trackLengthM,1));
    const out=new Map();
    for(const [id,anchor] of anchors.entries()){
      const rendered=renderAnchor(anchor,now);
      if(!rendered)continue;
      const last=display.get(id);
      const lag=last?last.absoluteDistanceM-rendered.absoluteDistanceM:0;
      if(lag>0&&lag<lapM*.05)rendered.absoluteDistanceM=last.absoluteDistanceM;
      out.set(id,{row:anchor.row,...rendered});
    }
    display=new Map([...out].map(([id,value])=>[id,{absoluteDistanceM:value.absoluteDistanceM,lateralOffsetM:value.lateralOffsetM}]));
    return out;
  }

  return {update,sample};
}
