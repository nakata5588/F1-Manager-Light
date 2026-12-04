// src/raceview/carMotion.js
// Presentation-only motion of canonical car positions between engine updates.
//
// Snapshot interpolation: the view keeps a short buffer of engine snapshots
// (keyed by canonical simulation time) and renders slightly in the past,
// interpolating each car between the two snapshots around the render time.
// There is no guessing ahead, so there are no corrections and cars never stop
// or slide back. The render clock runs at playback speed and is gently steered
// so it stays a small, steady delay behind the newest snapshot.

const MAX_SNAPSHOTS=12;
// Render delay, measured in snapshot intervals (sim time between updates).
const DELAY_INTERVALS=1.6;
// Below this real-time error the clock is steered; beyond it, it jumps.
const SNAP_REAL_MS=1200;
// Lateral moves (lane changes when a battle starts or ends) can be ~2 m in a
// single 0.1 s engine step. On screen they ease over a short real-time span
// and never exceed a lane-change speed that grows gently with playback speed.
const LATERAL_TAU_S=.14;
const LATERAL_MAX_MS=6;

const finite=(value,fallback=0)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const clamp=(value,min,max)=>Math.max(min,Math.min(max,Number(value)||0));

export function carKey(row){return String(row?.car_id||row?.driver_id||"");}

function snapshotFrom(rows,simMs){
  const cars=new Map();
  for(const row of Array.isArray(rows)?rows:[]){
    const id=carKey(row);
    if(!id)continue;
    cars.set(id,{
      row,
      absoluteDistanceM:finite(row?.absolute_distance_m,0),
      lateralOffsetM:finite(row?.lateral_offset_m,0),
    });
  }
  return {simMs,cars};
}

/**
 * Mutable motion state. Call `update(rows, …)` whenever the engine publishes a
 * snapshot and `sample(now)` every animation frame.
 */
export function createCarMotion(){
  let snapshots=[];
  let renderSimMs=null;
  let lastFrameRealMs=null;
  let latestRealMs=null;
  let playbackRunning=false;
  let playbackSpeed=1;
  let intervalSimMs=100; // smoothed sim time between consecutive snapshots
  let pseudoSimMs=0;     // fallback clock when snapshots carry no sim time
  let pseudoRealMs=null;
  let lastDtRealMs=0;
  let lateralSnap=true;
  const shownLateral=new Map();

  function update(rows,{playbackRunning:running=false,playbackSpeed:speed=1,simTimeMs=null}={}){
    const now=performance.now();
    playbackRunning=Boolean(running);
    const nextSpeed=Math.max(.05,finite(speed,1));
    // Sim time between updates scales with playback speed; rescale at once so
    // the render delay stays the same in real time after a speed change.
    if(nextSpeed!==playbackSpeed)intervalSimMs*=nextSpeed/playbackSpeed;
    playbackSpeed=nextSpeed;
    let simMs=Number(simTimeMs);
    if(!Number.isFinite(simMs)){
      // No canonical clock: derive one from real time and playback speed.
      if(pseudoRealMs!=null&&playbackRunning)pseudoSimMs+=(now-pseudoRealMs)*playbackSpeed;
      pseudoRealMs=now;
      simMs=pseudoSimMs;
    }
    const snapshot=snapshotFrom(rows,simMs);
    const latest=snapshots.at(-1);
    if(latest&&simMs<latest.simMs-1){
      // The race went backwards (restart, reload): start over.
      snapshots=[];
      renderSimMs=null;
      lateralSnap=true;
    }
    if(latest&&Math.abs(simMs-latest.simMs)<=1){
      // Same race time (e.g. a command was queued): refresh the data only.
      snapshots[snapshots.length-1]=snapshot;
    }else{
      if(latest){
        const gap=simMs-latest.simMs;
        if(gap>Math.max(4*intervalSimMs,SNAP_REAL_MS*playbackSpeed)){
          // A jump (fast-forward, autosim): show the new state straight away
          // instead of treating it as a normal update interval.
          renderSimMs=null;
          lateralSnap=true;
        }else if(gap>0){
          intervalSimMs=intervalSimMs*.8+gap*.2;
        }
      }
      snapshots.push(snapshot);
      if(snapshots.length>MAX_SNAPSHOTS)snapshots.shift();
      latestRealMs=now;
    }
    if(renderSimMs==null)renderSimMs=simMs;
  }

  function targetSimMs(now){
    const latest=snapshots.at(-1);
    if(!latest)return null;
    if(!playbackRunning)return latest.simMs;
    const sinceLatest=latestRealMs==null?0:Math.max(0,now-latestRealMs);
    const delay=intervalSimMs*DELAY_INTERVALS;
    return latest.simMs+sinceLatest*playbackSpeed-delay;
  }

  function advanceClock(now){
    const target=targetSimMs(now);
    if(target==null)return;
    const dtReal=lastFrameRealMs==null?0:clamp(now-lastFrameRealMs,0,250);
    lastFrameRealMs=now;
    lastDtRealMs=dtReal;
    if(renderSimMs==null){renderSimMs=target;return;}
    const errorRealMs=(target-renderSimMs)/playbackSpeed;
    if(Math.abs(errorRealMs)>SNAP_REAL_MS){renderSimMs=target;return;}
    if(!playbackRunning){
      // Paused: glide onto the final position.
      renderSimMs+=(target-renderSimMs)*Math.min(1,dtReal/120);
      return;
    }
    // Run at playback speed, nudged by at most ±20% to follow the target.
    const rate=clamp(1+errorRealMs/1000,.8,1.2);
    renderSimMs+=dtReal*playbackSpeed*rate;
  }

  /**
   * Returns Map(id → {row, absoluteDistanceM, lateralOffsetM, from, to, alpha}).
   * `row` is the newer of the two snapshots; `from`/`to` are the rows around
   * the render time so callers can blend other per-car state (pit stops).
   */
  function sample(now){
    const out=new Map();
    if(!snapshots.length)return out;
    advanceClock(now);
    const t=renderSimMs;
    let a=snapshots[0],b=snapshots[0];
    if(t>=snapshots.at(-1).simMs){
      a=b=snapshots.at(-1);
    }else if(t>snapshots[0].simMs){
      for(let k=1;k<snapshots.length;k+=1){
        if(snapshots[k].simMs>=t){a=snapshots[k-1];b=snapshots[k];break;}
      }
    }
    const span=b.simMs-a.simMs;
    const alpha=span>0?clamp((t-a.simMs)/span,0,1):1;
    const newest=snapshots.at(-1);
    const dtS=lastDtRealMs/1000;
    const ease=1-Math.exp(-dtS/LATERAL_TAU_S);
    const maxStep=LATERAL_MAX_MS*Math.sqrt(Math.max(1,playbackSpeed))*dtS;
    for(const [id,latestCar] of newest.cars.entries()){
      const to=b.cars.get(id)||latestCar;
      const from=a.cars.get(id)||to;
      const targetLateral=from.lateralOffsetM+(to.lateralOffsetM-from.lateralOffsetM)*alpha;
      let lateral=shownLateral.get(id);
      if(lateralSnap||lateral==null||!playbackRunning&&dtS===0){
        lateral=targetLateral;
      }else{
        lateral+=clamp((targetLateral-lateral)*ease,-maxStep,maxStep);
      }
      shownLateral.set(id,lateral);
      out.set(id,{
        row:to.row,
        absoluteDistanceM:from.absoluteDistanceM+(to.absoluteDistanceM-from.absoluteDistanceM)*alpha,
        lateralOffsetM:lateral,
        from:from.row,
        to:to.row,
        alpha,
      });
    }
    lateralSnap=false;
    return out;
  }

  return {update,sample};
}
