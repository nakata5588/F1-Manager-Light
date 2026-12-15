// src/domain/seasonReview.js
// End-of-season review and the regulation preview.
//
// seasonReview(gs) gathers, in one object, what the player has to see before
// confirming the next season: final standings, Board and sponsor objectives,
// the year's finances, how the drivers evolved, the decisions still open for
// next season and what changes in the rules. The same rule comparison feeds a
// mid-season inbox preview so there is time to react (current car or next).
//
// Pure functions over the game state: nothing here changes the save except
// applyRegulationPreview, which adds one inbox message per season.

import { currentBoardState } from "./boardState.js";
import { seasonRules } from "./seasonRules.js";
import { historicalQualifyingFormat } from "./qualifyingFormats.js";
import { nextSeasonRegulationImpact } from "./nextSeasonRegulations.js";
import {
  sponsorAnnualValue,
  sponsorNameOf,
  sponsorObjective,
  sponsorObjectiveMet,
  sponsorPenaltyShare,
  teamSeasonMetrics,
  teamSponsorContracts,
} from "./teamEconomy.js";
import {
  activeDriverContracts,
  driverIdOf,
  driverLineupSlots,
  expiringDriverContracts,
} from "./driverContracts.js";
import { activeStaffContracts, contractEndYear, pickValue, staffIdOf } from "./liveContracts.js";
import { normalizeNextSeasonCarProgramme } from "./nextSeasonCar.js";

const text=(value)=>String(value??"");
const num=(value,fallback=0)=>{
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const rows=(value)=>Array.isArray(value)?value:[];
const dateOnly=(value)=>text(value).slice(0,10);

export const REGULATION_PREVIEW_ID_PREFIX="regulation_preview_";

function playerTeamId(gs){
  return text(gs?.team?.team_id??gs?.team?.id);
}

function driverName(gs,driverId){
  const driver=rows(gs?.drivers).find((row)=>driverIdOf(row)===text(driverId))
    ||rows(gs?.dbDrivers).find((row)=>driverIdOf(row)===text(driverId));
  return text(driver?.display_name||driver?.name||driver?.driver_name||driverId);
}

function staffName(gs,staffId){
  const person=rows(gs?.staffCore).find((row)=>staffIdOf(row)===text(staffId))
    ||rows(gs?.dbStaffCore).find((row)=>staffIdOf(row)===text(staffId));
  return text(person?.display_name||person?.name||person?.staff_name||staffId);
}

function lastRaceDate(gs){
  const calendar=rows(gs?.calendar);
  if(!calendar.length)return "";
  const sorted=calendar.slice().sort((a,b)=>num(a?.round,999)-num(b?.round,999));
  const last=sorted[sorted.length-1];
  return dateOnly(last?.race_date??last?.date??last?.dateISO);
}

/** True once every Grand Prix of the active season has been run. */
export function seasonFinished(gs){
  const year=num(gs?.activeYear,NaN);
  const calendar=rows(gs?.calendar);
  if(!Number.isFinite(year)||!calendar.length)return false;
  const raced=rows(gs?.results).filter((event)=>num(event?.year,NaN)===year).length;
  if(raced>=calendar.length)return true;
  const last=lastRaceDate(gs);
  return Boolean(last&&dateOnly(gs?.currentDateISO)>last);
}

/**
 * Whether the next day would start a new season that the player has not yet
 * confirmed. The rollover waits for the review in that case.
 */
export function seasonReviewBlocksRollover(gs,nextDateISO){
  const year=num(gs?.activeYear,NaN);
  const nextYear=num(text(nextDateISO).slice(0,4),NaN);
  if(!Number.isFinite(year)||!Number.isFinite(nextYear)||nextYear<=year)return false;
  if(!playerTeamId(gs))return false;
  return num(gs?._seasonReviewConfirmedFor,NaN)!==year;
}

// ------------------------------------------------------------ regulations --

function describeCounting(rule){
  if(!rule||rule.type==="all")return "all results count";
  if(rule.type==="best")return `best ${rule.count} results count`;
  if(rule.type==="split"&&Array.isArray(rule.segments)){
    return rule.segments.map((s)=>`best ${s.count} of rounds ${s.from}–${s.to}`).join(" + ");
  }
  return text(rule.type);
}

function describeQualifying(format){
  if(!format)return "—";
  const sessions=num(format.session_count,1);
  const strategy=text(format.strategy||"best_time").replaceAll("_"," ");
  return `${strategy}, ${sessions} session${sessions===1?"":"s"}`;
}

const money=(value)=>{
  const n=num(value,0);
  if(Math.abs(n)>=1_000_000)return `$${(n/1_000_000).toFixed(n%1_000_000?1:0)}M`;
  if(Math.abs(n)>=1_000)return `$${Math.round(n/1_000)}k`;
  return `$${Math.round(n)}`;
};

/**
 * Every rule that differs between two seasons, as
 * {area, title, from, to, impact} rows ready to show.
 */
export function regulationChangesBetween(gs,fromYear,toYear){
  const a=seasonRules(gs,fromYear);
  const b=seasonRules(gs,toYear);
  const out=[];
  const add=(area,title,from,to,impact)=>{
    if(text(from)===text(to))return;
    out.push({area,title,from:text(from),to:text(to),impact:text(impact||"")});
  };

  add("Championship","Race points",a.championship.racePoints.join("-"),b.championship.racePoints.join("-"),
    "Changes how much each finish is worth in both championships.");
  add("Championship","Drivers' results that count",describeCounting(a.championship.driverCounting),describeCounting(b.championship.driverCounting),
    "Dropped scores change how much a bad weekend costs.");
  add("Championship","Constructors' results that count",describeCounting(a.championship.constructorCounting),describeCounting(b.championship.constructorCounting),"");
  add("Championship","Fastest lap point",num(a.championship.fastestLap?.points,0),num(b.championship.fastestLap?.points,0),"");

  add("Race","Refuelling",a.race.refuelling_allowed?"allowed":"banned",b.race.refuelling_allowed?"allowed":"banned",
    b.race.refuelling_allowed?"Fuel load becomes a strategy choice; lighter starts and planned stops.":"Cars start with the full race fuel; fuel saving matters again.");
  add("Race","Tyre stops",a.race.tyre_changes,b.race.tyre_changes,
    "Changes how useful an early stop (undercut) is.");
  add("Race","Dry compounds a car must use",a.race.mandatory_dry_compounds,b.race.mandatory_dry_compounds,"");
  add("Race","Era",a.race.label,b.race.label,text(b.race.notes));

  const qa=historicalQualifyingFormat(fromYear),qb=historicalQualifyingFormat(toYear);
  add("Qualifying","Format",describeQualifying(qa),describeQualifying(qb),"");

  const setupA=rows(a.setup.controls),setupB=rows(b.setup.controls);
  const added=setupB.filter((c)=>!setupA.includes(c)),removed=setupA.filter((c)=>!setupB.includes(c));
  if(added.length||removed.length){
    out.push({
      area:"Car setup",
      title:"Adjustable settings",
      from:setupA.join(", ").replaceAll("_"," "),
      to:setupB.join(", ").replaceAll("_"," "),
      impact:[added.length?`New: ${added.join(", ").replaceAll("_"," ")}.`:"",removed.length?`Removed: ${removed.join(", ").replaceAll("_"," ")}.`:""].filter(Boolean).join(" "),
    });
  }

  add("Finance","Prize money per point",money(a.finance.prize_money_per_point),money(b.finance.prize_money_per_point),"");
  add("Finance","Win bonus",money(a.finance.win_bonus),money(b.finance.win_bonus),"");
  add("Finance","Constructors' prize fund (winner)",money(a.finance.prize_fund_top),money(b.finance.prize_fund_top),"");
  add("Finance","Driver salary range",`${money(a.finance.min_salary_driver)}–${money(a.finance.max_salary_driver)}`,`${money(b.finance.min_salary_driver)}–${money(b.finance.max_salary_driver)}`,
    "Renewals and new signings are priced in the new range.");
  add("Finance","Sponsor market size",`×${num(a.finance.sponsor_scale,1)}`,`×${num(b.finance.sponsor_scale,1)}`,"");
  add("Contracts","Longest contract",`${num(a.contracts.max_length_y,0)} years`,`${num(b.contracts.max_length_y,0)} years`,"");

  try{
    const impact=nextSeasonRegulationImpact({...gs,activeYear:Number(fromYear)},{targetSeason:Number(toYear)});
    for(const change of rows(impact?.changes)){
      out.push({
        area:"Technical",
        title:text(change.title),
        from:"",
        to:"",
        impact:text(change.detail),
      });
    }
  }catch{
    // The technical comparison needs the car catalogue; without it only the
    // sporting and financial rules are compared.
  }
  return out;
}

/**
 * Where next season's data comes from: the historical tables, or generated
 * from this season when the year is not covered.
 */
export function nextSeasonDataSources(gs,toYear=num(gs?.activeYear,1980)+1){
  const target=Number(toYear);
  const fromCalendar=rows(gs?.dbCalendar).filter((row)=>num(row?.year??row?.season_year,NaN)===target).length;
  const finance=seasonRules(gs,target).finance;
  return [
    {
      item:"Calendar",
      source:fromCalendar?"data":"generated",
      detail:fromCalendar
        ?`${fromCalendar} Grands Prix from the historical calendar.`
        :`Not in the data: this season's ${rows(gs?.calendar).length} races are repeated with ${target} dates.`,
    },
    {
      item:"Prize money and salaries",
      source:finance?.source==="season_data"?"data":"generated",
      detail:finance?.source==="season_data"
        ?`From the ${target} financial rules.`
        :`No ${target} financial rules in the data: the era defaults are used.`,
    },
  ];
}

// --------------------------------------------------------------- review --

function seasonFinance(gs,year){
  const log=rows(gs?.financeLog).filter((tx)=>num(tx?.season,NaN)===Number(year));
  const byCategory=new Map();
  for(const tx of log){
    const key=text(tx?.category||"Other");
    const entry=byCategory.get(key)||{category:key,income:0,expense:0};
    const amount=num(tx?.amount,0);
    if(amount>=0)entry.income+=amount;else entry.expense+=Math.abs(amount);
    byCategory.set(key,entry);
  }
  const lines=[...byCategory.values()].sort((x,y)=>(y.income+y.expense)-(x.income+x.expense));
  const income=num(gs?.finances?.season_income,lines.reduce((s,l)=>s+l.income,0));
  const expense=num(gs?.finances?.season_spend,lines.reduce((s,l)=>s+l.expense,0));
  const balance=num(gs?.finances?.balance??gs?.team?.budget,0);
  const opening=num(gs?.finances?.opening_balance,balance-(income-expense));
  return {opening,income,expense,net:income-expense,balance,lines:lines.slice(0,10)};
}

function driverSeason(gs,driverId,year){
  let points=0,wins=0,podiums=0,best=null,starts=0,dnfs=0;
  for(const event of rows(gs?.results).filter((e)=>num(e?.year,NaN)===Number(year))){
    const row=rows(event?.classification).find((r)=>text(r?.driver_id)===text(driverId));
    if(!row)continue;
    starts+=1;
    points+=num(row?.points,0);
    const pos=num(row?.position,NaN);
    if(row?.retired){dnfs+=1;continue;}
    if(pos===1)wins+=1;
    if(pos>=1&&pos<=3)podiums+=1;
    if(Number.isFinite(pos)&&(best==null||pos<best))best=pos;
  }
  const standing=rows(gs?.standings?.drivers).find((r)=>text(r?.driver_id)===text(driverId));
  const log=gs?.driverAttrLog||{};
  const key=text(driverId).match(/(\d+)/)?.[1]?.padStart(4,"0")||text(driverId);
  const changes=rows(log[key]).filter((ch)=>text(ch?.date??ch?.dateISO).startsWith(String(year)));
  const attributeDelta=changes.reduce((s,ch)=>s+num(ch?.delta,0),0);
  const rating=rows(gs?.driverRatings).find((r)=>driverIdOf(r)===text(driverId))||{};
  return {
    driver_id:text(driverId),
    name:driverName(gs,driverId),
    position:num(standing?.position,0)||null,
    points:num(standing?.points,points),
    starts,wins,podiums,dnfs,best,
    attributeDelta:Number(attributeDelta.toFixed(2)),
    attributeChanges:changes.length,
    currentAbility:Number.isFinite(Number(rating?.current_ability))?Number(rating.current_ability):null,
    age:Number.isFinite(Number(rating?.age))?Number(rating.age):null,
  };
}

function describeSponsorObjective({type,target}){
  const n=Number(target)||1;
  if(type==="constructor_position")return `Constructors' top ${n}`;
  if(type==="branding")return "Brand exposure";
  if(type==="wins")return n===1?"Win a race":`Win ${n} races`;
  if(type==="podiums")return n===1?"A podium":`${n} podiums`;
  if(type==="points")return n===1?"Score a point":`${n} points`;
  if(type==="qualifying")return `${n} top-10 qualifying results`;
  return `${n} ${String(type).replaceAll("_"," ")}`;
}

function sponsorReview(gs,teamId,year,metrics){
  return teamSponsorContracts(gs,teamId,year).map((sp)=>{
    const objective=sponsorObjective(sp);
    const met=sponsorObjectiveMet(sp,metrics);
    const end=num(pickValue(sp,["end_year","until_year"],year),year);
    const penaltyShare=sponsorPenaltyShare(sp);
    return {
      name:sponsorNameOf(sp),
      objective:describeSponsorObjective(objective),
      met,
      penalty:met?0:Math.round(sponsorAnnualValue(sp)*penaltyShare),
      annual:sponsorAnnualValue(sp),
      expires:end<=year,
      endYear:end,
    };
  });
}

function pendingDecisions(gs,teamId,year){
  const nextYear=year+1;
  const out=[];
  const nextState={...gs,activeYear:nextYear};

  const slots=driverLineupSlots(nextState,teamId);
  const raceSeats=[slots.main,slots.second].filter(Boolean).length;
  if(raceSeats<2){
    out.push({
      id:"race_seats",
      severity:"critical",
      title:`${2-raceSeats} race seat${raceSeats===1?"":"s"} empty for ${nextYear}`,
      detail:"Sign or promote a driver before the first Grand Prix, or the car will not start.",
      route:"/MyDrivers",
    });
  }
  for(const contract of expiringDriverContracts(gs,{teamId})){
    const id=driverIdOf(contract);
    const renewed=activeDriverContracts(nextState,{teamId}).some((row)=>driverIdOf(row)===id);
    if(renewed)continue;
    out.push({
      id:`driver_${id}`,
      severity:"warning",
      title:`${driverName(gs,id)}'s contract ends`,
      detail:`Renew in Drivers or let the driver go at the end of ${year}.`,
      route:"/MyDrivers",
    });
  }

  const staffNext=new Set(activeStaffContracts(nextState,{teamId}).map(staffIdOf));
  for(const contract of activeStaffContracts(gs,{teamId})){
    if(contractEndYear(contract,year)!==year)continue;
    const id=staffIdOf(contract);
    if(staffNext.has(id))continue;
    const role=text(pickValue(contract,["role","role_name","position"],"Staff")).replaceAll("_"," ");
    out.push({
      id:`staff_${id}`,
      severity:"warning",
      title:`${staffName(gs,id)} (${role}) leaves after ${year}`,
      detail:"Renew in Staff or plan a replacement.",
      route:"/MyStaff",
    });
  }

  const sponsorsNext=teamSponsorContracts(gs,teamId,nextYear).length;
  const expiringSponsors=teamSponsorContracts(gs,teamId,year).filter((sp)=>num(pickValue(sp,["end_year","until_year"],year),year)<=year);
  if(expiringSponsors.length){
    out.push({
      id:"sponsors",
      severity:sponsorsNext?"info":"warning",
      title:`${expiringSponsors.length} sponsor deal${expiringSponsors.length===1?"":"s"} end${expiringSponsors.length===1?"s":""}`,
      detail:sponsorsNext
        ?`${sponsorsNext} deal${sponsorsNext===1?"":"s"} already run into ${nextYear}. Look for replacements in Finances.`
        :`No sponsor is signed for ${nextYear} yet. Sign new deals in Finances.`,
      route:"/Finances",
    });
  }

  const programme=normalizeNextSeasonCarProgramme(gs?.development?.nextSeasonCar,{activeYear:year});
  if(programme.status!=="completed"){
    out.push({
      id:"next_car",
      severity:programme.status==="not_started"?"warning":"info",
      title:programme.status==="not_started"
        ?`No ${nextYear} car programme`
        :`${nextYear} car ${Math.round(programme.overall_progress)}% ready`,
      detail:programme.status==="not_started"
        ?"The team starts the new season with this year's car carried over."
        :"The unfinished part of the programme is carried over as a less developed car.",
      route:"/Car?view=development",
    });
  }
  return out;
}

/** Everything the end-of-season screen shows, for the active season. */
export function seasonReview(gs){
  const year=num(gs?.activeYear,1980);
  const nextYear=year+1;
  const teamId=playerTeamId(gs);
  const teamName=text(gs?.team?.team_name||gs?.team?.name||teamId);
  const metrics=teamId?teamSeasonMetrics(gs,teamId,year):null;
  const board=teamId?currentBoardState(gs):null;

  const lineup=teamId
    ?activeDriverContracts(gs,{teamId,raceOnly:true}).map(driverIdOf)
    :[];
  const seen=new Set();
  const drivers=lineup.filter((id)=>!seen.has(id)&&seen.add(id)).map((id)=>driverSeason(gs,id,year));

  return {
    year,
    nextYear,
    team:teamId?{
      id:teamId,
      name:teamName,
      position:metrics?.constructorPosition??null,
      fieldSize:metrics?.fieldSize??0,
      points:metrics?.points??0,
      wins:metrics?.wins??0,
      podiums:metrics?.podiums??0,
    }:null,
    standings:{
      drivers:rows(gs?.standings?.drivers).slice(0,10),
      teams:rows(gs?.standings?.teams).slice(0,10),
    },
    board:board?{
      expectation:board.expectationLabel,
      confidence:Math.round(num(board.confidence,0)*100),
      objectives:rows(board.objectives).map((o)=>({
        title:o.title,
        desc:o.desc,
        met:num(o.progress,0)>=1,
        progress:Math.round(num(o.progress,0)*100),
      })),
    }:null,
    sponsors:teamId?sponsorReview(gs,teamId,year,metrics):[],
    finance:teamId?seasonFinance(gs,year):null,
    drivers,
    pending:teamId?pendingDecisions(gs,teamId,year):[],
    regulations:regulationChangesBetween(gs,year,nextYear),
    dataSources:nextSeasonDataSources(gs,nextYear),
  };
}

// ------------------------------------------------------ mid-season preview --

/**
 * Once per season, when half of the Grands Prix have been run, the inbox gets
 * the list of rule changes for next season. The message is posted even when
 * nothing changes, so the player knows the car can be carried over.
 */
export function applyRegulationPreview(gs){
  if(!gs||!playerTeamId(gs))return gs;
  const year=num(gs?.activeYear,NaN);
  if(!Number.isFinite(year))return gs;
  const id=`${REGULATION_PREVIEW_ID_PREFIX}${year}`;
  const inbox=rows(gs?.inbox);
  if(inbox.some((msg)=>text(msg?.id)===id))return gs;
  const total=rows(gs?.calendar).length;
  const raced=rows(gs?.results).filter((event)=>num(event?.year,NaN)===year).length;
  if(!total||raced<Math.ceil(total/2))return gs;

  const changes=regulationChangesBetween(gs,year,year+1);
  const sources=nextSeasonDataSources(gs,year+1).filter((row)=>row.source!=="data");
  const lines=changes.length
    ?changes.map((c)=>`• ${c.area} — ${c.title}${c.from||c.to?`: ${c.from} → ${c.to}`:""}${c.impact?`\n  ${c.impact}`:""}`)
    :["No sporting, financial or technical rule changes are planned. This year's car can be developed into next season."];
  const body=[
    `Half of the ${year} season is done. These are the rule changes for ${year+1}:`,
    "",
    ...lines,
    ...(sources.length?["",...sources.map((s)=>`Note: ${s.detail}`)]:[]),
    "",
    "Weigh this when splitting work between the current car and the next one (Development).",
  ].join("\n");
  return {
    ...gs,
    inbox:[{
      id,
      date:dateOnly(gs?.currentDateISO),
      from:"Sporting Director",
      type:"REGULATIONS",
      tag:"Regulations",
      subject:changes.length
        ?`${year+1} regulations: ${changes.length} change${changes.length===1?"":"s"}`
        :`${year+1} regulations: no changes`,
      body,
      unread:true,
    },...inbox],
  };
}
