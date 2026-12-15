// src/domain/firstSteps.js
// First steps of a new career: a short checklist on Home that leads the
// player through the decisions to take before the first Grand Prix. Items
// that the game can check tick themselves; the others are ticked by the
// player. The list disappears when everything is done, when the player hides
// it, or once the first Grand Prix of the career has been run.

import { driverLineupSlots } from "./driverContracts.js";
import { raceEngineerAssignmentStatus } from "./driverStaffAssignments.js";
import { teamSponsorContracts } from "./teamEconomy.js";

const text=(value)=>String(value??"");
const rows=(value)=>Array.isArray(value)?value:[];

function state(gs){
  const raw=gs?.firstSteps&&typeof gs.firstSteps==="object"?gs.firstSteps:{};
  return {dismissed:Boolean(raw.dismissed),done:raw.done&&typeof raw.done==="object"?raw.done:{}};
}

/** The checklist with each item's state. */
export function firstStepsChecklist(gs){
  const teamId=text(gs?.team?.team_id??gs?.team?.id);
  const year=Number(gs?.activeYear);
  const {done}=state(gs);
  const slots=teamId?driverLineupSlots(gs,teamId):{};
  const seats=[slots.main,slots.second].filter(Boolean).length;
  let engineers=null;
  try{engineers=teamId?raceEngineerAssignmentStatus(gs,teamId):null;}catch{engineers=null;}
  const sponsors=teamId?teamSponsorContracts(gs,teamId,year).length:0;
  const projects=rows(gs?.development?.projects).length;

  const items=[
    {
      id:"drivers",
      title:"Confirm two race drivers",
      detail:seats>=2?"Both race seats are filled.":`${2-seats} race seat${seats===1?"":"s"} still empty.`,
      route:"/MyDrivers",
      auto:seats>=2,
    },
    {
      id:"engineers",
      title:"Pair each driver with a race engineer",
      detail:engineers?.status==="not_recorded"
        ?"Not recorded for this era: nothing to do."
        :text(engineers?.label||"Assign engineers in Staff."),
      route:"/MyStaff",
      auto:!engineers||engineers.status!=="incomplete",
    },
    {
      id:"sponsors",
      title:"Sign a sponsor",
      detail:sponsors?`${sponsors} deal${sponsors===1?"":"s"} running this season.`:"No sponsor yet: income comes only from prize money.",
      route:"/Finances",
      auto:sponsors>0,
    },
    {
      id:"board",
      title:"Read the Board's objectives",
      detail:"What the Board expects this season and what happens if you miss it.",
      route:"/Board",
      auto:false,
    },
    {
      id:"development",
      title:"Start a development project",
      detail:projects?"A project is under way.":"Upgrades take weeks: start early to have them for the middle of the season.",
      route:"/Car?view=development",
      auto:projects>0,
    },
    {
      id:"first_gp",
      title:"Plan the first Grand Prix",
      detail:"Check the calendar, the track and the practice programmes before the weekend.",
      route:"/CalendarPage",
      auto:false,
    },
  ];
  return items.map((item)=>({...item,done:Boolean(item.auto||done[item.id]),manual:!item.auto&&Boolean(done[item.id])}));
}

/** Whether the checklist is shown on Home. */
export function firstStepsVisible(gs){
  if(!text(gs?.team?.team_id??gs?.team?.id))return false;
  if(state(gs).dismissed)return false;
  const startYear=Number(gs?.careerMeta?.sourceSeason??gs?.activeYear);
  if(Number(gs?.activeYear)!==startYear)return false;
  if(rows(gs?.results).some((event)=>Number(event?.year)===Number(gs?.activeYear)))return false;
  return firstStepsChecklist(gs).some((item)=>!item.done);
}

/** Items still open, for a reminder before the first race weekend. */
export function pendingFirstSteps(gs){
  return firstStepsVisible(gs)?firstStepsChecklist(gs).filter((item)=>!item.done):[];
}

/** State patch that ticks (or unticks) a step by hand. */
export function firstStepsPatch(gs,id,doneValue=true){
  const current=state(gs);
  return {firstSteps:{...current,done:{...current.done,[id]:Boolean(doneValue)}}};
}

/** State patch that hides the checklist for good. */
export function dismissFirstStepsPatch(gs){
  return {firstSteps:{...state(gs),dismissed:true}};
}
