// src/engine/AIEconomyEngine.js
// Operating economy of the AI teams, under the same rules as the player:
// sponsors pay monthly (plus the upfront on signing), drivers and staff are
// paid every month, facilities and the engine supply cost money, races pay
// prize money and sponsor/driver bonuses, and the end of the season brings
// sponsor bonuses or penalties. The constructors' fund is paid at the end of
// the season up to 1979, and from 1981 as commercial rights through the next
// season (commercialRights.js).
//
// The AI's cash is aiTechnicalWorld.teams[id].budget, the same money its
// technical department spends on development. A team that wins earns more and
// can develop more; a team that fails its sponsors has less next year.

import {
  constructorsPrizeMoney,
  racePrizeMoney,
  seasonIsComplete,
  sponsorAnnualValue,
  sponsorIdOf,
  sponsorMonthlyFee,
  sponsorNameOf,
  sponsorObjectiveMet,
  sponsorPenaltyShare,
  sponsorUpfront,
  teamAnnualBudgetLines,
  teamDriverPayroll,
  teamSeasonMetrics,
  teamSponsorContracts,
  teamStartingBudget,
} from "../domain/teamEconomy.js";
import { aiSponsorSignings, takenSponsorIds } from "../domain/sponsorMarket.js";
import { commercialRightsApply, commercialRightsForSeason, commercialRightsLabel } from "../domain/commercialRights.js";

const text=(value)=>String(value??"");
const num=(value,fallback=0)=>{
  const parsed=Number(value);
  return Number.isFinite(parsed)?parsed:fallback;
};
const dateOnly=(value)=>text(value).slice(0,10);
const rows=(value)=>Array.isArray(value)?value:[];

function nextDayISO(iso){
  const date=new Date(`${dateOnly(iso)}T00:00:00Z`);
  if(Number.isNaN(date.getTime()))return "";
  date.setUTCDate(date.getUTCDate()+1);
  return date.toISOString().slice(0,10);
}
function isLastDayOfMonth(iso){
  const next=nextDayISO(iso);
  return Boolean(next)&&next.endsWith("-01");
}
function playerTeamId(gs){
  return text(gs?.team?.team_id??gs?.team?.id);
}
function aiTeamIds(gs){
  const player=playerTeamId(gs);
  return Object.keys(gs?.aiTechnicalWorld?.teams||{})
    .filter((id)=>id&&id!==player)
    .sort();
}
function resultKey(result){
  return text(result?.key??`${result?.year}:${result?.round??result?.roundIndex??result?.gp_id??""}`);
}
function seasonResults(gs,year){
  return rows(gs?.results).filter((row)=>Number(row?.year)===Number(year));
}
function account(state){
  const acc=state?.operating_account||{};
  return {
    opened_at:acc.opened_at||null,
    months_closed:rows(acc.months_closed),
    results_credited:rows(acc.results_credited),
    upfronts_paid:rows(acc.upfronts_paid),
    seasons_closed:rows(acc.seasons_closed),
    season:acc.season||null,
    sponsor_market_year:acc.sponsor_market_year??null,
    history:rows(acc.history),
    support_total:num(acc.support_total,0),
  };
}
function sponsorStartDate(sp,year){
  const explicit=dateOnly(sp?.start_date??sp?.since??sp?.date_start);
  if(explicit)return explicit;
  const start=num(sp?.start_year??sp?.year,year);
  return `${start}-01-01`;
}

/** Book one movement on an AI team: cash, ledger and the season totals. */
function book(state,acc,{dateISO,year,category,desc,amount,sig}){
  const delta=Math.round(num(amount,0));
  if(!delta)return state;
  const log=rows(state?.finance_log);
  if(sig&&log.some((row)=>row?.sig===sig))return state;
  const season=acc.season&&Number(acc.season.year)===Number(year)
    ?acc.season
    :{year:Number(year),income:0,expense:0,prize_money:0,sponsors:0,salaries:0};
  acc.season={
    ...season,
    income:season.income+(delta>0?delta:0),
    expense:season.expense+(delta<0?-delta:0),
    prize_money:season.prize_money+(/^(Prize|Commercial Rights)/.test(category)&&delta>0?delta:0),
    sponsors:season.sponsors+(/^Sponsor/.test(category)?delta:0),
    salaries:season.salaries+(/^Salar/.test(category)?-delta:0),
  };
  return {
    ...state,
    budget:num(state?.budget,0)+delta,
    finance_log:[
      ...log,
      {
        id:sig?`ai_tx_${sig}`:`ai_tx_${dateISO}_${log.length+1}`,
        sig:sig||null,
        dateISO,
        type:delta>0?"income":"expense",
        category,
        desc,
        amount:delta,
        source:"ai_operating_economy",
      },
    ].slice(-500),
  };
}

/**
 * First tick: the team's season budget becomes its cash, the same opening
 * budget the player gets from team_brands. Old saves only had a smaller
 * technical envelope, so the difference is credited once.
 */
function openAccount(gs,teamId,state,acc,today){
  if(state?.economy?.operating)return state;
  const year=Number(gs?.activeYear)||Number(today.slice(0,4));
  const brandBudget=teamStartingBudget(gs,teamId,year);
  const initial=num(state?.initial_budget,num(state?.budget,0));
  let next={...state};
  if(brandBudget>initial){
    next=book(next,acc,{
      dateISO:today,
      year,
      category:"Season Budget",
      desc:`Season ${year} budget`,
      amount:brandBudget-initial,
      sig:`ai_open:${teamId}:${year}`,
    });
    next.initial_budget=brandBudget;
  }
  acc.opened_at=today;
  return {...next,economy:{...(next?.economy||{}),operating:true}};
}

function payUpfronts(gs,teamId,state,acc,today,year){
  let next=state;
  for(const sp of teamSponsorContracts(gs,teamId,year)){
    const amount=sponsorUpfront(sp);
    if(amount<=0)continue;
    const start=sponsorStartDate(sp,year);
    if(today<start)continue;
    const key=`${sponsorIdOf(sp)}:${num(sp?.start_year??sp?.year,year)}`;
    if(acc.upfronts_paid.includes(key))continue;
    next=book(next,acc,{
      dateISO:today,
      year,
      category:"Sponsor - Upfront",
      desc:sponsorNameOf(sp),
      amount,
      sig:`ai_up:${teamId}:${key}`,
    });
    acc.upfronts_paid=[...acc.upfronts_paid,key].slice(-60);
  }
  return next;
}

function closeMonth(gs,teamId,state,acc,today,year){
  const month=today.slice(0,7);
  if(acc.months_closed.includes(month))return state;
  const lines=teamAnnualBudgetLines(gs,teamId,year);
  const sponsors=teamSponsorContracts(gs,teamId,year)
    .reduce((sum,sp)=>sum+sponsorMonthlyFee(sp),0);
  let next=state;
  // TV and commercial rights (from 1981), for last season's position.
  const rights=commercialRightsForSeason(gs,teamId,Number(month.slice(0,4))||year);
  const entries=[
    ["Sponsor - Monthly","Sponsor fees",sponsors],
    ["Commercial Rights",rights.applies?`Commercial rights, ${commercialRightsLabel(rights)}`:"Commercial rights",rights.applies?rights.monthly:0],
    ["Salary - Driver","Driver salaries",-lines.drivers/12],
    ["Salary - Staff","Staff salaries",-lines.staff/12],
    ["Facilities - Maintenance","Facilities",-lines.maintenance/12],
    ["Engine Supply","Engine supply",-lines.engine/12],
  ];
  for(const [category,desc,amount] of entries){
    next=book(next,acc,{
      dateISO:today,
      year,
      category,
      desc:`${desc} — ${month}`,
      amount,
      sig:`ai_m:${teamId}:${month}:${category}`,
    });
  }
  acc.months_closed=[...acc.months_closed,month].slice(-24);
  return next;
}

function creditRaces(gs,teamId,state,acc,today,year){
  let next=state;
  const sponsors=teamSponsorContracts(gs,teamId,year);
  const drivers=new Map(teamDriverPayroll(gs,teamId,year).map((row)=>[row.id,row]));
  for(const result of seasonResults(gs,year)){
    const key=resultKey(result);
    if(!key||acc.results_credited.includes(key))continue;
    const classification=rows(result?.classification);
    const gpName=text(result?.gpName??result?.gp_name??result?.name??key);
    const prize=racePrizeMoney(gs,year,classification,teamId);
    next=book(next,acc,{
      dateISO:today,
      year,
      category:"Prize Money",
      desc:`${gpName} — ${prize.points} pt${prize.points===1?"":"s"}${prize.won?" + win bonus":""}`,
      amount:prize.amount,
      sig:`ai_prize:${teamId}:${key}`,
    });

    const teamRows=classification.filter((row)=>text(row?.team_id)===text(teamId)&&!row?.retired);
    const won=teamRows.some((row)=>Number(row?.position)===1);
    const podium=teamRows.some((row)=>Number(row?.position)>=1&&Number(row?.position)<=3);
    for(const sp of sponsors){
      const bonus=won?num(sp?.bonus_win,0):podium?num(sp?.bonus_podium,0):0;
      next=book(next,acc,{
        dateISO:today,
        year,
        category:"Sponsor - Bonus",
        desc:`${sponsorNameOf(sp)} — ${won?"win":"podium"} @ ${gpName}`,
        amount:bonus,
        sig:`ai_spb:${teamId}:${key}:${sponsorIdOf(sp)}`,
      });
    }
    for(const row of teamRows){
      const driver=drivers.get(text(row?.driver_id));
      if(!driver)continue;
      const position=Number(row?.position);
      const bonus=position===1?driver.bonusWin:position<=3?driver.bonusPodium:0;
      next=book(next,acc,{
        dateISO:today,
        year,
        category:"Salary - Driver Bonus",
        desc:`${driver.name} — ${position===1?"win":"podium"} @ ${gpName}`,
        amount:-bonus,
        sig:`ai_drb:${teamId}:${key}:${driver.id}`,
      });
    }
    acc.results_credited=[...acc.results_credited,key].slice(-60);
  }
  return next;
}

function closeSeason(gs,teamId,state,acc,today,year){
  if(acc.seasons_closed.includes(Number(year))||!seasonIsComplete(gs,year))return state;
  const metrics=teamSeasonMetrics(gs,teamId,year);
  let next=state;

  // When next season pays commercial rights (from 1981), this position is
  // paid through it instead of a season-end fund.
  if(metrics.constructorPosition&&!commercialRightsApply(Number(year)+1)){
    next=book(next,acc,{
      dateISO:today,
      year,
      category:"Prize Money - Constructors",
      desc:`Constructors' P${metrics.constructorPosition} of ${metrics.fieldSize}`,
      amount:constructorsPrizeMoney(gs,year,metrics.constructorPosition,metrics.fieldSize),
      sig:`ai_fund:${teamId}:${year}`,
    });
  }

  const champion=metrics.constructorPosition===1;
  for(const sp of teamSponsorContracts(gs,teamId,year)){
    const name=sponsorNameOf(sp);
    const id=sponsorIdOf(sp);
    if(champion){
      next=book(next,acc,{
        dateISO:today,
        year,
        category:"Sponsor - Bonus",
        desc:`${name} — constructors' title`,
        amount:num(sp?.bonus_championship,0),
        sig:`ai_spc:${teamId}:${year}:${id}`,
      });
    }
    if(!sponsorObjectiveMet(sp,metrics)){
      next=book(next,acc,{
        dateISO:today,
        year,
        category:"Sponsor - Penalty",
        desc:`${name} — objective missed`,
        amount:-sponsorAnnualValue(sp)*sponsorPenaltyShare(sp),
        sig:`ai_spp:${teamId}:${year}:${id}`,
      });
    }
  }

  const season=acc.season&&Number(acc.season.year)===Number(year)?acc.season:{income:0,expense:0};
  acc.history=[
    ...acc.history.filter((row)=>Number(row?.year)!==Number(year)),
    {
      year:Number(year),
      constructors_position:metrics.constructorPosition,
      points:metrics.points,
      wins:metrics.wins,
      income:Math.round(num(season.income,0)),
      expense:Math.round(num(season.expense,0)),
      prize_money:Math.round(num(season.prize_money,0)),
      closing_budget:Math.round(num(next?.budget,0)),
    },
  ].slice(-20);
  acc.seasons_closed=[...acc.seasons_closed,Number(year)].slice(-20);
  return next;
}

/**
 * AI teams cannot go bust: the owner covers a negative balance plus one
 * month of running costs, as AI teams are kept alive in Motorsport Manager.
 */
function ownerSupport(gs,teamId,state,acc,today,year){
  const budget=num(state?.budget,0);
  if(budget>=0)return state;
  const monthly=teamAnnualBudgetLines(gs,teamId,year).fixedCosts/12;
  const amount=Math.round((-budget+monthly)/10_000)*10_000;
  acc.support_total+=amount;
  return book(state,acc,{
    dateISO:today,
    year,
    category:"Owner Support",
    desc:"Owner covers the deficit",
    amount,
    sig:`ai_owner:${teamId}:${today}`,
  });
}

function teamDue(gs,teamId,state,today,year){
  if(!state?.economy?.operating)return true;
  const acc=account(state);
  if(Number(acc.sponsor_market_year)!==Number(year))return true;
  if(isLastDayOfMonth(today)&&!acc.months_closed.includes(today.slice(0,7)))return true;
  if(seasonResults(gs,year).some((result)=>!acc.results_credited.includes(resultKey(result))))return true;
  if(seasonIsComplete(gs,year)&&!acc.seasons_closed.includes(Number(year)))return true;
  return teamSponsorContracts(gs,teamId,year).some((sp)=>
    sponsorUpfront(sp)>0&&
    today>=sponsorStartDate(sp,year)&&
    !acc.upfronts_paid.includes(`${sponsorIdOf(sp)}:${num(sp?.start_year??sp?.year,year)}`)
  );
}

export function aiEconomyDue(gs){
  const today=dateOnly(gs?.currentDateISO);
  if(!today)return false;
  const year=Number(gs?.activeYear)||Number(today.slice(0,4));
  return aiTeamIds(gs).some((id)=>teamDue(gs,id,gs.aiTechnicalWorld.teams[id],today,year));
}

export function applyAIEconomy(gs){
  const today=dateOnly(gs?.currentDateISO);
  if(!today||!gs?.aiTechnicalWorld?.teams)return gs;
  const year=Number(gs?.activeYear)||Number(today.slice(0,4));
  const teams={...gs.aiTechnicalWorld.teams};
  let changed=false;
  let sponsorsContracts=null;
  let taken=null;

  for(const teamId of aiTeamIds(gs)){
    const before=teams[teamId];
    if(!teamDue(gs,teamId,before,today,year))continue;
    const acc=account(before);

    // Once a season, a team with no main sponsor goes to the market. Outside
    // the historical catalogue's eras this is where AI teams find their money.
    if(Number(acc.sponsor_market_year)!==Number(year)){
      const current={...gs,sponsorsContracts:sponsorsContracts||rows(gs?.sponsorsContracts)};
      taken=taken||takenSponsorIds(current,year);
      const signed=aiSponsorSignings(current,teamId,year,{taken});
      if(signed.length)sponsorsContracts=[...(sponsorsContracts||rows(gs?.sponsorsContracts)),...signed];
      acc.sponsor_market_year=Number(year);
    }
    const view=sponsorsContracts?{...gs,sponsorsContracts}:gs;

    let state=openAccount(view,teamId,before,acc,today);
    state=payUpfronts(view,teamId,state,acc,today,year);
    state=creditRaces(view,teamId,state,acc,today,year);
    if(isLastDayOfMonth(today))state=closeMonth(view,teamId,state,acc,today,year);
    state=closeSeason(view,teamId,state,acc,today,year);
    state=ownerSupport(view,teamId,state,acc,today,year);
    state={
      ...state,
      operating_account:acc,
      finance_summary:{
        ...(state?.finance_summary||{}),
        balance:num(state?.budget,0),
        budget:num(state?.budget,0),
      },
    };
    teams[teamId]=state;
    changed=true;
  }

  if(!changed)return gs;
  return {
    ...gs,
    ...(sponsorsContracts?{sponsorsContracts}:{}),
    aiTechnicalWorld:{...gs.aiTechnicalWorld,teams},
  };
}

/**
 * How much an AI team may commit to new technical projects this season:
 * 30% of the season's sponsor and commercial rights money, 15% of the cash it started the season
 * with beyond a year of running costs, and half of the prize money it has won
 * so far. Winning pays for development, as in Motorsport Manager; the rest of
 * the money stays as the team's reserve and carries over to next season.
 */
export function aiDevelopmentAllowance(gs,teamId,state){
  if(!state?.economy?.operating)return null;
  const year=Number(gs?.activeYear)||Number(dateOnly(gs?.currentDateISO).slice(0,4));
  const lines=teamAnnualBudgetLines(gs,teamId,year);
  const upfronts=teamSponsorContracts(gs,teamId,year)
    .filter((sp)=>num(sp?.start_year??sp?.year,year)===year)
    .reduce((sum,sp)=>sum+sponsorUpfront(sp),0);
  const opening=num(state?.economy?.opening_budget,num(state?.initial_budget,0));
  const log=rows(state?.finance_log).filter((row)=>Number(text(row?.dateISO??row?.date).slice(0,4))===year);
  const prize=log
    .filter((row)=>row?.source==="ai_operating_economy"&&/^Prize/.test(text(row?.category))&&num(row?.amount,0)>0)
    .reduce((sum,row)=>sum+num(row.amount,0),0);
  const spent=log
    .filter((row)=>row?.source!=="ai_operating_economy"&&num(row?.amount,0)<0)
    .reduce((sum,row)=>sum-num(row.amount,0),0);
  const allowance=Math.round(
    0.30*(lines.sponsorsAnnual+lines.commercialRightsAnnual+upfronts)+
    0.15*Math.max(0,opening-lines.fixedCosts)+
    0.50*prize
  );
  return {allowance,spent:Math.round(spent),remaining:Math.max(0,allowance-Math.round(spent))};
}
