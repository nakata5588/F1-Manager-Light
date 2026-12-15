// src/domain/advanceStops.js
// Deadlines and the points where "Continue" stops.
//
// applyDeadlineReminders(gs) runs with the daily inbox sync. It posts one
// action message (with a deadline) the first time each of these is due:
//   • a race seat is empty with the next Grand Prix two weeks away or less;
//   • driver contracts, staff contracts or sponsor deals end this season with
//     nothing signed for next year: 60 days before the last Grand Prix and
//     again after it;
//   • half the season is gone and the next car programme has not started.
// advanceStopReason() decides whether a multi-day advance stops after a day:
// a race weekend, the season review, or any new message that asks for a
// decision (inboxPriority "high").

import { inboxPriority } from "./inboxCategories.js";
import {
  activeDriverContracts,
  driverIdOf,
  driverLineupSlots,
  expiringDriverContracts,
} from "./driverContracts.js";
import { activeStaffContracts, contractEndYear, pickValue, staffIdOf } from "./liveContracts.js";
import { teamSponsorContracts, sponsorNameOf } from "./teamEconomy.js";
import { normalizeNextSeasonCarProgramme } from "./nextSeasonCar.js";

const text=(value)=>String(value??"");
const rows=(value)=>Array.isArray(value)?value:[];
const num=(value,fallback=NaN)=>{
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const dateOnly=(value)=>text(value).slice(0,10);

export const DEADLINE_PREFIX="deadline_";

function addDays(iso,days){
  const [y,m,d]=dateOnly(iso).split("-").map(Number);
  if(!y)return "";
  const date=new Date(Date.UTC(y,(m||1)-1,d||1));
  date.setUTCDate(date.getUTCDate()+days);
  return date.toISOString().slice(0,10);
}

function gpDate(gp){
  return dateOnly(gp?.race_date??gp?.date??gp?.dateISO);
}

function sortedCalendar(gs){
  return rows(gs?.calendar).slice().sort((a,b)=>num(a?.round,999)-num(b?.round,999));
}

function driverName(gs,driverId){
  const driver=rows(gs?.drivers).find((row)=>driverIdOf(row)===text(driverId));
  return text(driver?.display_name||driver?.name||driverId);
}

function staffName(gs,staffId){
  const person=rows(gs?.staffCore).find((row)=>staffIdOf(row)===text(staffId));
  return text(person?.display_name||person?.name||staffId);
}

/** Every reminder that is due today, as inbox messages (not yet filtered for duplicates). */
export function dueDeadlineReminders(gs){
  const teamId=text(gs?.team?.team_id??gs?.team?.id);
  const year=num(gs?.activeYear,NaN);
  const today=dateOnly(gs?.currentDateISO);
  if(!teamId||!Number.isFinite(year)||!today)return [];
  const calendar=sortedCalendar(gs);
  const lastRace=gpDate(calendar[calendar.length-1]);
  const out=[];
  const message=(id,{type,subject,body,deadline,route,label})=>({
    id,
    date:today,
    from:type==="FINANCE"?"Commercial Department":type==="DEV"?"Technical Director":"Team Management",
    type,
    subject,
    body,
    deadline,
    action_required:true,
    priority:"high",
    actions:[{label,route}],
    unread:true,
  });

  // Empty race seat before the next Grand Prix.
  const raced=rows(gs?.results).filter((event)=>num(event?.year,NaN)===year).length;
  const nextGp=calendar[raced]||null;
  const nextDate=gpDate(nextGp);
  if(nextDate&&today<=nextDate&&addDays(today,14)>=nextDate){
    const slots=driverLineupSlots(gs,teamId);
    const seats=[slots.main,slots.second].filter(Boolean).length;
    if(seats<2){
      out.push(message(`deadline_seats_${year}_r${raced+1}`,{
        type:"CONTRACT",
        subject:`Race seat empty before the ${text(nextGp?.gp_name||nextGp?.name||"next Grand Prix")}`,
        body:`Only ${seats} race driver${seats===1?" is":"s are"} signed. Sign a driver or promote the reserve before ${nextDate}, or the car will not start.`,
        deadline:nextDate,
        route:"/MyDrivers",
        label:"Open drivers",
      }));
    }
  }

  if(lastRace){
    const stages=[
      {id:"early",from:addDays(lastRace,-60),deadlineText:`before the end of ${year}`},
      {id:"final",from:addDays(lastRace,1),deadlineText:"before the new season starts"},
    ].filter((stage)=>today>=stage.from);
    const nextYearState={...gs,activeYear:year+1};
    const signedNext=new Set(activeDriverContracts(nextYearState,{teamId}).map(driverIdOf));
    const drivers=expiringDriverContracts(gs,{teamId}).map(driverIdOf).filter((id)=>!signedNext.has(id));
    const staffNext=new Set(activeStaffContracts(nextYearState,{teamId}).map(staffIdOf));
    const staff=activeStaffContracts(gs,{teamId})
      .filter((row)=>contractEndYear(row,year)===year&&!staffNext.has(staffIdOf(row)));
    const sponsorsNext=teamSponsorContracts(gs,teamId,year+1).length;
    const sponsorsEnding=teamSponsorContracts(gs,teamId,year)
      .filter((sp)=>num(pickValue(sp,["end_year","until_year"],year),year)<=year);

    for(const stage of stages){
      if(drivers.length){
        out.push(message(`deadline_drivers_${year}_${stage.id}`,{
          type:"CONTRACT",
          subject:`Driver contracts ending: decide ${stage.deadlineText}`,
          body:`These contracts end in ${year} and nothing is signed for ${year+1}:\n${drivers.map((id)=>`• ${driverName(gs,id)}`).join("\n")}\n\nRenew them in Drivers or plan the replacements.`,
          deadline:`${year}-12-31`,
          route:"/MyDrivers",
          label:"Open drivers",
        }));
      }
      if(staff.length){
        out.push(message(`deadline_staff_${year}_${stage.id}`,{
          type:"STAFF",
          subject:`Staff contracts ending: decide ${stage.deadlineText}`,
          body:`These staff contracts end in ${year}:\n${staff.map((row)=>`• ${staffName(gs,staffIdOf(row))} (${text(pickValue(row,["role","role_name"],"staff")).replaceAll("_"," ")})`).join("\n")}\n\nRenew them in Staff or plan replacements.`,
          deadline:`${year}-12-31`,
          route:"/MyStaff",
          label:"Open staff",
        }));
      }
      if(sponsorsEnding.length&&!sponsorsNext){
        out.push(message(`deadline_sponsors_${year}_${stage.id}`,{
          type:"FINANCE",
          subject:`No sponsor signed for ${year+1}`,
          body:`These deals end in ${year}:\n${sponsorsEnding.map((sp)=>`• ${sponsorNameOf(sp)}`).join("\n")}\n\nSign new partners in Finances so next season does not start without commercial income.`,
          deadline:`${year}-12-31`,
          route:"/Finances",
          label:"Open finances",
        }));
      }
    }
  }

  // Next car programme not started at half distance.
  if(calendar.length&&raced>=Math.ceil(calendar.length/2)){
    const programme=normalizeNextSeasonCarProgramme(gs?.development?.nextSeasonCar,{activeYear:year});
    if(programme.status==="not_started"){
      out.push(message(`deadline_nextcar_${year}`,{
        type:"DEV",
        subject:`${year+1} car programme not started`,
        body:`Half of the season is done and no work has started on the ${year+1} car. Without it the team starts next season with this year's car carried over.`,
        deadline:lastRace||`${year}-12-31`,
        route:"/Car?view=development",
        label:"Open development",
      }));
    }
  }
  return out;
}

/**
 * Adds the due reminders that are not in the inbox yet (newest first), and
 * marks earlier reminders resolved once their condition no longer holds
 * (contract renewed, seat filled, programme started), so they stop asking
 * for action.
 */
export function applyDeadlineReminders(gs){
  if(!gs)return gs;
  const inbox=rows(gs?.inbox);
  const due=dueDeadlineReminders(gs);
  const dueIds=new Set(due.map((msg)=>msg.id));
  const known=new Set(inbox.map((msg)=>text(msg?.id)));
  const fresh=due.filter((msg)=>!known.has(msg.id));
  let changed=fresh.length>0;
  const kept=inbox.map((msg)=>{
    const id=text(msg?.id);
    if(!id.startsWith(DEADLINE_PREFIX)||msg?.resolved||dueIds.has(id))return msg;
    changed=true;
    return {...msg,resolved:true,action_required:false,priority:"normal"};
  });
  if(!changed)return gs;
  return {...gs,inbox:[...fresh,...kept]};
}

/**
 * Why a multi-day advance should stop after this day, or null to carry on.
 * `result` is what advanceOneDayUntilBreak returned.
 */
export function advanceStopReason(previous,next,result=null){
  if(result?.breakReason==="race_weekend")return {reason:"race_weekend",label:"Race weekend"};
  if(result?.breakReason==="season_review")return {reason:"season_review",label:"Season review"};
  if(result?.breakReason)return {reason:text(result.breakReason),label:text(result.breakReason).replaceAll("_"," ")};
  if(next?.showSeasonSummary&&!previous?.showSeasonSummary)return {reason:"season_review",label:"Season review"};
  const before=new Set(rows(previous?.inbox).map((msg)=>text(msg?.id)));
  const fresh=rows(next?.inbox).filter((msg)=>!before.has(text(msg?.id))&&inboxPriority(msg)==="high");
  if(fresh.length){
    const first=fresh[0];
    return {
      reason:"inbox",
      label:text(first?.subject??first?.title??"New message"),
      count:fresh.length,
    };
  }
  return null;
}
