// src/race2/presentation/RaceEventPresenter.js
// RW10B: presentation-only mapping for canonical RaceState events.
//
// RaceState owns structured facts. This module turns those facts into human
// readable labels/text for UI surfaces without changing or recalculating race
// state, classification, timing or consequences.

export const RACE_EVENT_PRESENTATION_VERSION=1;

const finite=(value,fallback=null)=>{
  if(value===null||value===undefined||value==="")return fallback;
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const text=(value)=>String(value??"").trim();

function humanize(value){
  const raw=text(value).replaceAll("_"," ").replace(/\s+/g," ");
  if(!raw)return "Race update";
  return raw.charAt(0).toUpperCase()+raw.slice(1);
}

function rows(value){
  return Array.isArray(value)?value:[];
}

function driverId(row){
  return text(row?.driver_id??row?.driverId??row?.id);
}

function driverName(context,id){
  const wanted=text(id);
  const row=rows(context?.drivers).find((driver)=>driverId(driver)===wanted);
  const explicit=text(row?.display_name??row?.name);
  const composed=`${row?.first_name??""} ${row?.last_name??""}`.trim();
  return explicit||composed||wanted||"Unknown driver";
}

function tyreName(context,id){
  const wanted=text(id);
  if(!wanted)return null;
  const row=rows(context?.tyres).find((tyre)=>
    text(tyre?.tyre_id??tyre?.id)===wanted
  );
  return text(
    row?.compound_name
    ??row?.compound
    ??row?.name
    ??wanted
  )||null;
}

function eventDriverIds(event){
  const ids=Array.isArray(event?.driverIds)
    ?event.driverIds
    :Array.isArray(event?.driver_ids)
      ?event.driver_ids
      :[];
  const explicit=text(event?.driver_id);
  return [...new Set([
    ...ids.map(text).filter(Boolean),
    explicit,
  ].filter(Boolean))];
}

function primaryDriverName(event,context){
  return driverName(context,eventDriverIds(event)[0]);
}

function pairNames(event,context){
  const ids=eventDriverIds(event);
  return [
    driverName(context,ids[0]),
    driverName(context,ids[1]),
  ];
}

function controlName(value){
  const key=text(value).toUpperCase();
  return {
    GREEN:"Green flag",
    LOCAL_YELLOW:"Yellow flag",
    VSC:"Virtual Safety Car",
    SAFETY_CAR:"Safety Car",
    RED_FLAG:"Red flag",
  }[key]??humanize(key);
}

function controlChangedText(payload={}){
  const from=text(payload?.from).toUpperCase();
  const to=text(payload?.to).toUpperCase();
  const source=text(payload?.source).toLowerCase();

  if(to==="GREEN"){
    if(from==="RED_FLAG"||source==="restart")return "Race restarted under green flag";
    return "Green flag — racing resumes";
  }
  if(to==="LOCAL_YELLOW")return "Yellow flag deployed";
  if(to==="VSC")return "Virtual Safety Car deployed";
  if(to==="SAFETY_CAR")return "Safety Car deployed";
  if(to==="RED_FLAG")return "Red flag — race suspended";
  return `${controlName(from)} → ${controlName(to)}`;
}

function weatherReportText(payload={}){
  const kind=text(payload?.kind).toLowerCase();
  const band=humanize(payload?.rainBand||"rain").toLowerCase();
  const intensity=finite(payload?.rainIntensity,null);
  if(kind==="rain_started")return "Rain has started";
  if(kind==="rain_stopped")return "The rain has stopped";
  if(kind==="rain_rising"){
    return intensity!=null
      ?`Rain intensity is rising — ${Math.round(intensity*100)}% now`
      :`Rain intensity is rising — ${band} rain now`;
  }
  if(kind==="rain_easing"){
    return intensity!=null
      ?`Rain is easing — ${Math.round(intensity*100)}% now`
      :`Rain is easing — ${band} rain now`;
  }
  if(kind==="standing_water")return "Standing water is building on the circuit";
  if(kind==="visibility")return "Visibility is deteriorating in the spray";
  if(kind==="drying_track")return "The racing line is drying quickly";
  return "Weather conditions are changing";
}

function tyreWeatherFeedbackText(driver,payload={}){
  const have=text(payload?.tyreCategory).toLowerCase();
  const wanted=text(payload?.recommendedCategory).toLowerCase();
  let message="These tyres don't feel right for the conditions.";

  if(have==="dry"&&wanted==="intermediate"){
    message="It's getting slippery. Intermediates are becoming an option.";
  }else if(have==="dry"&&wanted==="wet"){
    message="I'm really struggling for grip — it's too wet for slicks.";
  }else if(have==="intermediate"&&wanted==="wet"){
    message="There's too much standing water for the intermediates.";
  }else if(have==="intermediate"&&wanted==="dry"){
    message="The track is drying — the intermediates are overheating.";
  }else if(have==="wet"&&wanted==="dry"){
    message="The track is too dry for the wets; they're overheating.";
  }else if(have==="wet"&&wanted==="intermediate"){
    message="The wets are starting to overheat; intermediates may be quicker now.";
  }

  return `${driver}: "${message}"`;
}

function lossText(ms){
  const value=finite(ms,null);
  return value==null?"":` — ${(value/1000).toFixed(1)}s lost`;
}

function presentation(label,message,iconKey="update",priority="normal"){
  return {
    version:RACE_EVENT_PRESENTATION_VERSION,
    label,
    text:message,
    iconKey,
    priority,
  };
}

export function canonicalRaceFlagNotice(view){
  const status=text(view?.status).toLowerCase();
  if(status==="finished"){
    return {
      type:"CHEQUERED",
      label:"CHEQUERED FLAG",
      subtitle:"RACE FINISHED",
      reason:"Race distance complete",
    };
  }

  const current=text(view?.current_control||"GREEN").toUpperCase();
  if(current==="GREEN"){
    return {
      type:"GREEN",
      label:"GREEN FLAG",
      subtitle:"TRACK CLEAR",
      reason:"Racing conditions",
    };
  }

  const controlState=view?.race_control_state||{};
  const events=rows(view?.events);
  const latestChange=events.slice().reverse().find((event)=>
    text(event?.type).toLowerCase()==="race_control_changed"&&
    text(event?.payload?.to).toUpperCase()===current
  );
  const source=text(controlState?.source||latestChange?.payload?.source).toLowerCase();
  const label={
    LOCAL_YELLOW:"YELLOW FLAG",
    SAFETY_CAR:"SAFETY CAR",
    VSC:"VIRTUAL SAFETY CAR",
    RED_FLAG:"RED FLAG",
  }[current]||humanize(current).toUpperCase();
  const subtitle={
    LOCAL_YELLOW:"CAUTION",
    SAFETY_CAR:"DEPLOYED",
    VSC:"VIRTUAL SAFETY CAR",
    RED_FLAG:"SESSION STOPPED",
  }[current]||"RACE CONTROL";
  const reason=source==="weather"
    ?"Weather conditions"
    :source==="incident"
      ?"Incident on track"
      :source==="restart"
        ?"Race restart procedure"
        :"Race control intervention";

  return {type:current,label,subtitle,reason};
}

export function canonicalRaceEventRequiresPause(event,{playerDriverIds=[]}={}){
  const type=text(event?.type).toLowerCase();
  const payload=event?.payload&&typeof event.payload==="object"?event.payload:{};
  const playerDrivers=new Set(rows(playerDriverIds).map(text).filter(Boolean));
  const involvesPlayer=eventDriverIds(event).some((id)=>playerDrivers.has(id));

  if(type==="race_control_changed"){
    return ["VSC","SAFETY_CAR","RED_FLAG"].includes(text(payload?.to).toUpperCase());
  }
  if(type==="weather_report"){
    return ["rain_started","rain_stopped","standing_water","visibility"].includes(
      text(payload?.kind).toLowerCase()
    );
  }
  if(type==="driver_feedback")return involvesPlayer;
  if(["mechanical_failure","retirement","accident","contact"].includes(type))return true;
  if(type==="damage")return text(payload?.source).toLowerCase()==="contact"||involvesPlayer;
  if(type==="pit_service_completed")return involvesPlayer||Boolean(payload?.crewError);
  if(type==="command_ignored")return involvesPlayer;
  if(type==="team_order_refused")return involvesPlayer;
  if(type==="penalty_issued")return involvesPlayer;
  return false;
}

const PENALTY_OFFENCE_LABELS={
  jump_start:"false start",
  pit_speeding:"speeding in the pit lane",
  unsafe_release:"unsafe release",
  causing_collision:"causing a collision",
};

function offenceText(payload){
  const id=text(payload?.offence);
  return PENALTY_OFFENCE_LABELS[id]||humanize(id||"incident").toLowerCase();
}

export function batchCanonicalRaceAttentionEvents(events,context={}){
  const important=rows(events).filter((event)=>canonicalRaceEventRequiresPause(event,context));
  if(!important.length)return null;

  const latestTick=Math.max(...important.map((event)=>finite(event?.tick,-1)));
  const sameTick=important.filter((event)=>finite(event?.tick,-1)===latestTick);
  if(sameTick.length===1)return sameTick[0];

  const sequence=Math.max(...sameTick.map((event)=>finite(event?.sequence,0)));
  const lapValues=sameTick.map((event)=>finite(event?.lap,null)).filter((value)=>value!=null);
  const sectorValues=sameTick.map((event)=>finite(event?.sector,null)).filter((value)=>value!=null);
  const ids=sameTick.map((event)=>text(event?.id||event?.key||event?.sequence)).filter(Boolean);

  return {
    type:"event_batch",
    tick:latestTick,
    sequence,
    lap:lapValues.length?Math.max(...lapValues):null,
    sector:sectorValues.length&&new Set(sectorValues).size===1?sectorValues[0]:null,
    events:sameTick,
    event_key:`rw2_event_batch:${latestTick}:${ids.join("|")}`,
    display_label:`${sameTick.length} race updates`,
    display_icon_key:sameTick[0]?.display_icon_key??"update",
    display_priority:"critical",
  };
}

export function presentCanonicalRaceEvent(event,context={}){
  const type=text(event?.type).toLowerCase();
  const payload=event?.payload&&typeof event.payload==="object"?event.payload:{};
  const driver=primaryDriverName(event,context);
  const [first,second]=pairNames(event,context);

  if(type==="weather_report"){
    const kind=text(payload?.kind).toLowerCase();
    const priority=["rain_started","rain_stopped","standing_water","visibility"].includes(kind)
      ?"important"
      :"info";
    return presentation(
      "Weather",
      weatherReportText(payload),
      "weather",
      priority
    );
  }

  if(type==="driver_feedback"){
    const radio={
      tyres_worn:["The tyres are going off, I'm losing grip.","important"],
      tyres_finished:["The tyres are finished! I need to box.","critical"],
      fuel_short:["We won't make the finish on fuel at this pace.","important"],
      engine_hot:["The engine is running hot, I'm losing power.","important"],
    }[text(payload?.kind).toLowerCase()];
    if(radio){
      return presentation(
        "Team radio",
        `${driver}: "${radio[0]}"`,
        "feedback",
        radio[1]
      );
    }
    if(text(payload?.kind).toLowerCase()==="tyre_weather_mismatch"){
      return presentation(
        "Driver feedback",
        tyreWeatherFeedbackText(driver,payload),
        "feedback",
        "important"
      );
    }
    return presentation(
      "Driver feedback",
      `${driver}: "${humanize(payload?.kind||"race update")}"`,
      "feedback",
      "normal"
    );
  }

  if(type==="race_control_changed"){
    const to=text(payload?.to).toUpperCase();
    return presentation(
      "Race Control",
      controlChangedText(payload),
      "race_control",
      to==="RED_FLAG"?"critical":"important"
    );
  }

  if(type==="race_control_extended"){
    const mode=controlName(payload?.mode);
    return presentation(
      "Race Control",
      `${mode} period extended`,
      "race_control",
      "important"
    );
  }

  if(type==="race_control_assessment"){
    const action=controlName(payload?.action);
    const source=text(payload?.source);
    return presentation(
      "Race Control assessment",
      source
        ?`${action} recommended after ${humanize(source).toLowerCase()}`
        :`${action} recommended`,
      "race_control",
      "info"
    );
  }

  if(type==="penalty_investigation"){
    return presentation(
      "Stewards",
      second&&text(payload?.offence)==="causing_collision"
        ?`Incident between ${first} and ${second} under investigation`
        :`${driver} under investigation — ${offenceText(payload)}`,
      "race_control",
      "normal"
    );
  }

  if(type==="penalty_no_action"){
    return presentation(
      "Stewards",
      `No further action for ${driver} — ${offenceText(payload)}`,
      "race_control",
      "info"
    );
  }

  if(type==="penalty_issued"){
    const valueS=finite(payload?.valueS,null);
    const sanction=text(payload?.penaltyType)==="drive_through"
      ?payload?.converted
        ?`drive-through converted to ${valueS==null?"a time penalty":`+${valueS}s`}`
        :"drive-through penalty"
      :valueS===60
        ?"one-minute penalty"
        :`${valueS==null?"":valueS+"-second "}time penalty`;
    return presentation(
      "Penalty",
      payload?.offence
        ?`${driver}: ${sanction} for ${offenceText(payload)}`
        :`${driver}: ${sanction}`,
      "race_control",
      "important"
    );
  }

  if(type==="penalty_served"){
    return presentation(
      "Penalty served",
      `${driver} serves the drive-through${lossText(payload?.lossMs)}`,
      "pit",
      "normal"
    );
  }

  if(type==="pit_entry"){
    if(payload?.driveThrough){
      return presentation(
        "Drive-through",
        `${driver} comes in for the drive-through`,
        "pit",
        "normal"
      );
    }
    const reason=text(payload?.reason);
    return presentation(
      "Pit entry",
      reason
        ?`${driver} enters the pits — ${humanize(reason).toLowerCase()}`
        :`${driver} enters the pits`,
      "pit",
      "normal"
    );
  }

  if(type==="pit_service_completed"){
    const compound=tyreName(context,payload?.tyreTo);
    const tyreAction=compound&&payload?.tyreChanged===true
      ?`changes to ${compound} tyres`
      :null;
    const repaired=rows(payload?.repairedComponents).map((component)=>
      text(component).replaceAll("_"," ")
    ).filter(Boolean);
    const repairAction=repaired.length
      ?`repairs ${repaired.join(", ")}`
      :null;
    const actions=[
      tyreAction,
      payload?.refuelled?"refuels":null,
      repairAction,
    ].filter(Boolean);
    const queueMs=finite(payload?.queueDelayMs,0);
    const crewDelayMs=finite(payload?.crewErrorDelayMs,0);
    const delays=[
      payload?.doubleStack&&queueMs>0?`double-stack delay ${(queueMs/1000).toFixed(1)}s`:null,
      payload?.crewError&&crewDelayMs>0?`crew delay ${(crewDelayMs/1000).toFixed(1)}s`:null,
    ].filter(Boolean);
    const serviceText=actions.length
      ?`${driver} ${actions.join(" and ")}`
      :`${driver} completes pit service`;
    return presentation(
      "Pit service",
      delays.length?`${serviceText} — ${delays.join(" · ")}`:serviceText,
      "pit",
      payload?.crewError?"important":"normal"
    );
  }

  if(type==="pit_exit"){
    return presentation(
      "Pit exit",
      `${driver} exits the pits${lossText(payload?.lossMs)}`,
      "pit",
      "normal"
    );
  }

  if(type==="mechanical_failure"){
    const reason=humanize(payload?.reason||"mechanical problem");
    return presentation(
      "Mechanical problem",
      `${driver} — ${reason}`,
      "failure",
      "critical"
    );
  }

  if(type==="retirement"){
    const reason=text(payload?.reason);
    return presentation(
      "Retirement",
      reason
        ?`${driver} retires — ${humanize(reason)}`
        :`${driver} retires`,
      "retirement",
      "critical"
    );
  }

  if(type==="accident"){
    const severity=text(payload?.severity);
    return presentation(
      "Race incident",
      severity
        ?`${driver} has a ${humanize(severity).toLowerCase()} accident`
        :`${driver} has an accident`,
      "incident",
      payload?.retirement?"critical":"important"
    );
  }

  if(type==="damage"){
    const severity=text(payload?.severity);
    const source=text(payload?.source);
    const damage=payload?.damage&&typeof payload.damage==="object"?payload.damage:{};
    const components=rows(damage?.damaged_components)
      .map((component)=>{
        const id=text(component);
        const pct=finite(damage?.components?.[id]?.damage_pct,null);
        return id
          ?`${id.replaceAll("_"," ")}${pct==null?"":` ${Math.round(pct)}%`}`
          :null;
      })
      .filter(Boolean);
    const overall=finite(damage?.overall_damage_pct,null);
    const detail=severity?`${humanize(severity).toLowerCase()} damage`:"damage";
    const facts=[
      overall==null?null:`${Math.round(overall)}% overall`,
      components.length?components.join(", "):null,
    ].filter(Boolean);
    const base=source==="contact"
      ?`${driver} suffers ${detail} after contact`
      :`${driver} suffers ${detail}`;
    return presentation(
      "Car damage",
      facts.length?`${base} — ${facts.join(" · ")}`:base,
      "damage",
      "important"
    );
  }

  if(type==="contact"){
    return presentation(
      "Contact",
      second?`Contact between ${first} and ${second}`:`Contact involving ${first}`,
      "incident",
      "important"
    );
  }

  if(type==="overtake_started"){
    const passKind=text(payload?.passKind).toLowerCase();
    if(passKind==="lapping"){
      return presentation("Lapping",second?`${first} moves to lap ${second}`:
        `${first} approaches backmarker traffic`,"battle","info");
    }
    if(passKind==="unlapping"){
      return presentation("Unlapping",second?`${first} tries to unlap from ${second}`:
        `${first} tries to regain a lap`,"battle","info");
    }
    return presentation(
      "Battle",
      second?`${first} attacks ${second}`:`${first} starts an overtaking attempt`,
      "battle",
      "normal"
    );
  }

  if(type==="overtake_completed"){
    const passKind=text(payload?.passKind).toLowerCase();
    if(passKind==="lapping"){
      return presentation("Lapping",second?`${first} laps ${second}`:
        `${first} clears backmarker traffic`,"battle","info");
    }
    if(passKind==="unlapping"){
      return presentation("Unlapping",second?`${first} unlaps from ${second}`:
        `${first} regains a lap`,"battle","info");
    }
    return presentation(
      "Overtake",
      second?`${first} passes ${second}`:`${first} completes the overtake`,
      "battle",
      "normal"
    );
  }

  if(type==="overtake_failed"){
    return presentation(
      "Battle",
      second?`${second} holds off ${first}`:`${first}'s overtaking attempt fails`,
      "battle",
      "normal"
    );
  }

  if(type==="overtake_aborted"){
    return presentation(
      "Battle",
      second
        ?`Overtaking attempt between ${first} and ${second} is aborted`
        :`${first}'s overtaking attempt is aborted`,
      "battle",
      "info"
    );
  }

  if(type==="red_flag_work"){
    const workType=text(payload?.workType).toLowerCase();
    if(workType==="tyre_change"){
      const compound=tyreName(context,payload?.tyreToId)||text(payload?.tyreTo)||"new";
      return presentation(
        "Red Flag work",
        `${driver} changes to ${compound} tyres during the suspension`,
        "pit",
        "normal"
      );
    }
    if(workType==="damage_repair"){
      const components=rows(payload?.repairedComponents)
        .map((component)=>text(component).replaceAll("_"," "))
        .filter(Boolean);
      return presentation(
        "Red Flag work",
        `${driver} has ${components.length?components.join(", "):"accident damage"} repaired during the suspension`,
        "damage",
        "normal"
      );
    }
    if(workType==="restart_strategy"){
      const details=[
        payload?.paceMode?`pace ${humanize(payload.paceMode).toLowerCase()}`:null,
        payload?.pitPlan?`plan ${humanize(payload.pitPlan).toLowerCase()}`:null,
      ].filter(Boolean);
      return presentation(
        "Restart strategy",
        `${driver}${details.length?`: ${details.join(" · ")}`:" strategy updated"}`,
        "command",
        "info"
      );
    }
  }

  if(type==="command_applied"){
    const command=text(payload?.commandType).toLowerCase();
    if(command==="pace"){
      return presentation(
        "Team radio",
        `${driver}: pace set to ${humanize(payload?.paceMode).toLowerCase()}`,
        "command",
        "normal"
      );
    }
    if(command==="pit"){
      const compound=tyreName(context,payload?.tyreId);
      const repaired=rows(payload?.repairComponents).map((component)=>
        text(component).replaceAll("_"," ")
      ).filter(Boolean);
      const details=[
        compound?`${compound} tyres`:null,
        payload?.refuel?"refuel":null,
        repaired.length?`repair ${repaired.join(", ")}`:null,
      ].filter(Boolean);
      return presentation(
        "Team radio",
        `${driver} is called to pit${details.length?` for ${details.join(" + ")}`:""}`,
        "command",
        "normal"
      );
    }
    if(command==="team_order"){
      const teammate=driverName(context,payload?.teammateDriverId);
      return presentation(
        "Team radio",
        `${driver} is told to let ${teammate} through`,
        "command",
        "important"
      );
    }
    return presentation(
      "Team radio",
      `${driver}: ${humanize(command||"command")} applied`,
      "command",
      "normal"
    );
  }

  if(type==="team_order_refused"){
    const teammate=driverName(context,payload?.teammateDriverId);
    return presentation(
      "Driver feedback",
      `${driver} refuses the order to let ${teammate} through`,
      "feedback",
      "important"
    );
  }

  if(type==="team_order_completed"){
    return presentation(
      "Team order",
      second?`${first} lets ${second} through`:`${first} completes the team order`,
      "command",
      "normal"
    );
  }

  if(type==="team_order_aborted"){
    return presentation(
      "Team order",
      second?`Team order between ${first} and ${second} is aborted`:`${first}'s team order is aborted`,
      "command",
      "info"
    );
  }

  if(type==="command_cancelled"){
    const command=humanize(payload?.commandType||"order").toLowerCase();
    return presentation(
      "Team radio",
      `${driver}: ${command} cancelled`,
      "command",
      "info"
    );
  }

  if(type==="command_ignored"){
    return presentation(
      "Team radio",
      `${driver}: command could not be applied`,
      "command",
      "info"
    );
  }

  return presentation(
    humanize(type||"race update"),
    eventDriverIds(event).length
      ?`${driver} — ${humanize(type||"race update")}`
      :humanize(type||"race update"),
    "update",
    "info"
  );
}
