// src/domain/sponsorMarket.js
// Sponsor market for any season. The historical catalogue only covers a few
// eras (it is rich around 1980 and almost empty after 1990), so every season
// also gets fictional commercial partners whose value follows the era's
// budgets. As in Motorsport Manager, small teams always find entry-level
// deals; the big historical sponsors still ask for results.

import { preferLiveRows } from "./liveContracts.js";
import { sponsorAnnualValue, sponsorIsActiveInYear } from "./teamEconomy.js";
import { financeEraDefaults } from "./seasonRules.js";
import { teamReputation } from "./teamReputation.js";

const text=(value)=>String(value??"");
const unwrap=(value)=>(value&&typeof value==="object"&&"result" in value)?value.result:value;
const num=(value,fallback=0)=>{
  const raw=unwrap(value);
  if(raw===null||raw===undefined||raw==="")return fallback;
  const parsed=Number(raw);
  return Number.isFinite(parsed)?parsed:fallback;
};
const pick=(row,keys,fallback=undefined)=>{
  for(const key of keys){
    const value=unwrap(row?.[key]);
    if(value!==undefined&&value!==null&&value!=="")return value;
  }
  return fallback;
};
const rows=(value)=>Array.isArray(value)?value:[];
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const round=(value,step)=>Math.max(step,Math.round(value/step)*step);

function hash(value){
  let h=2166136261;
  for(const ch of text(value)){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}
  return h>>>0;
}
function unit(value){
  return (hash(value)%10_000)/10_000;
}

export function sponsorTier(sp){
  const raw=text(pick(sp,["type","tier","category","sponsor_reputation"],"secondary")).toLowerCase();
  return /main|major|title/.test(raw)?"main":"secondary";
}

// Sponsor money relative to 1980. Seasons with team budgets in team_brands
// use their median budget; the era's sponsor scale (seasonRules.js) covers
// the others.
const REFERENCE_BUDGET_1980=12_000_000;

export function sponsorEraScale(gs,year){
  const budgets=preferLiveRows(gs,"teamBrands","dbTeamBrands")
    .filter((row)=>num(row?.year,NaN)===Number(year))
    .map((row)=>num(pick(row,["starting_budget","start_budget","budget_start"],0),0))
    .filter((value)=>value>0)
    .sort((a,b)=>a-b);
  const table=financeEraDefaults(year).sponsor_scale;
  if(budgets.length<4)return table;
  const median=budgets[Math.floor(budgets.length/2)];
  return clamp(median/REFERENCE_BUDGET_1980,table*0.4,table*2.5);
}

// No team starts from nothing: even a brand-new entry has a few small
// partners willing to talk (the entry tier of the generated market).
export const COMMERCIAL_SCORE_FLOOR=15;

/**
 * Commercial Score (0–100): what the market thinks of the team.
 * - reputation: the team's history (titles, wins, podiums, recent form and
 *   years in F1, from teamReputation), the main part;
 * - prestige from the board's expectation for the team;
 * - championship position this season (before the first race, reputation);
 * - board reputation and results this season.
 */
export function teamCommercialProfile(gs,teamId,{boardReputation=null}={}){
  const standings=rows(gs?.standings?.teams).slice().sort((a,b)=>num(b?.points,0)-num(a?.points,0));
  const index=standings.findIndex((row)=>text(pick(row,["team_id","constructor_id","id"],""))===text(teamId));
  const position=index>=0?index+1:null;
  const totalTeams=Math.max(1,standings.length||rows(gs?.teams).length||1);

  let wins=0;
  let podiums=0;
  let races=0;
  for(const event of rows(gs?.results).filter((row)=>Number(row?.year)===Number(gs?.activeYear))){
    races+=1;
    for(const row of rows(event?.classification)){
      if(text(row?.team_id)!==text(teamId))continue;
      const p=Number(row?.position);
      if(p===1)wins+=1;
      if(p>=1&&p<=3)podiums+=1;
    }
  }

  const brand=preferLiveRows(gs,"teamBrands","dbTeamBrands").find((row)=>
    text(pick(row,["team_id","team","constructor"],""))===text(teamId)
  );
  const expectation=text(pick(brand,["board_expectation"],"")).toLowerCase();
  let prestige=0.42;
  if(/championship|title/.test(expectation))prestige=0.78;
  else if(/race_wins|wins/.test(expectation))prestige=0.70;
  else if(/podium/.test(expectation))prestige=0.60;
  else if(/points|midfield|top/.test(expectation))prestige=0.48;
  else if(/surviv|backmarker|debut/.test(expectation))prestige=0.32;

  let reputation=0.45;
  try{
    const value=Number(teamReputation(gs,teamId));
    if(Number.isFinite(value))reputation=clamp(value/100,0,1);
  }catch{}

  const standingScore=position&&races>0
    ?Math.max(0.2,1-(position-1)/Math.max(1,totalTeams-1))
    :reputation;
  const boardRep=clamp(num(boardReputation,0.5),0,1);
  const resultsScore=Math.min(1,0.35+wins*0.18+podiums*0.06);
  const score=clamp(
    reputation*0.45+prestige*0.15+standingScore*0.20+boardRep*0.10+resultsScore*0.10,
    COMMERCIAL_SCORE_FLOOR/100,
    1
  );
  return {score,position,totalTeams,wins,podiums,boardRep,reputation,prestige};
}

/**
 * The team's Commercial Score now (0–100). The player's score moves race by
 * race (sponsor satisfaction, see GPEngine); before it has a value, or for
 * any other team, it comes from the commercial profile. Never below the floor.
 */
export function currentCommercialScore(gs,teamId){
  const playerTeamId=text(gs?.team?.team_id??gs?.team?.id??"");
  const stored=gs?.commercialScore;
  const hasStored=stored!==null&&stored!==undefined&&stored!==""&&Number.isFinite(Number(stored));
  if(hasStored&&text(teamId)===playerTeamId){
    return Math.max(COMMERCIAL_SCORE_FLOOR,Math.min(100,Math.round(Number(stored))));
  }
  const profile=teamCommercialProfile(gs,teamId,{boardReputation:gs?.board?.reputation});
  return Math.round(profile.score*100);
}

const OBJECTIVE_THRESHOLDS=Object.freeze({
  wins:0.68,
  podiums:0.58,
  top_6:0.50,
  top_10:0.38,
  qualifying:0.30,
  points:0.25,
  branding:0.15,
});

/**
 * Commercial Score a sponsor asks for. Generated partners carry their own
 * requirement; catalogue sponsors ask by objective, plus a premium for the
 * biggest deals of their era.
 */
export function sponsorRequirement(sp,{eraScale=1}={}){
  const explicit=num(sp?.required_score,NaN);
  if(Number.isFinite(explicit))return clamp(explicit,0,0.95);
  const objective=text(pick(sp,["objective_type"],"")).toLowerCase().replace(/\s+/g,"_");
  const base=OBJECTIVE_THRESHOLDS[objective]??0.25;
  const annual=sponsorAnnualValue(sp)/Math.max(0.05,eraScale);
  const premium=annual>=3_500_000?0.05:annual>=2_500_000?0.025:0;
  return Math.min(0.85,base+premium);
}

export function sponsorEligibility(sp,commercialScore,{eraScale=1}={}){
  const required=sponsorRequirement(sp,{eraScale});
  const score=clamp(num(commercialScore,0)/100,0,1);
  const objective=text(pick(sp,["objective_type"],"")).toLowerCase().replace(/_/g," ")||"brand fit";
  const eligible=score>=required;
  return {
    eligible,
    required,
    score,
    text:eligible
      ?`Eligible · ${objective} requirement met`
      :`Needs Commercial Score ${Math.round(required*100)} for ${objective} (current ${Math.round(score*100)})`,
  };
}

// Fictional partners: no real brand is put into an era it never sponsored.
const FICTIONAL_PARTNERS=Object.freeze([
  ["Apex Lubricants","Oil"],["Nordvik Watches","Watches"],["Atlas Insurance","Finance"],
  ["Vega Electronics","Electronics"],["Corsa Tyres Retail","Automotive"],["Helios Fuels","Fuel"],
  ["Meridian Bank","Finance"],["Falco Spirits","Drinks"],["Orbis Airlines","Travel"],
  ["Kestrel Tools","Industry"],["Lumen Cameras","Electronics"],["Tessaro Fashion","Fashion"],
  ["Granite Logistics","Logistics"],["Polar Beverages","Drinks"],["Riviera Hotels","Travel"],
  ["Stratos Telecom","Telecom"],["Brava Coffee","Food"],["Quantum Office","Industry"],
  ["Sabre Batteries","Automotive"],["Aurora Paints","Industry"],
  ["Cobalt Engineering","Industry"],["Sirocco Tobacco","Tobacco"],["Monarch Brewing","Drinks"],
  ["Pinnacle Computers","Electronics"],["Tidewater Shipping","Logistics"],["Alto Motor Oil","Oil"],
  ["Crestline Jeans","Fashion"],["Zenith Pharma","Health"],["Halcyon Records","Media"],
  ["Ironbridge Steel","Industry"],["Solano Foods","Food"],["Vantage Radio","Media"],
  ["Equinox Sportswear","Fashion"],["Larkspur Cosmetics","Beauty"],["Northstar Energy","Fuel"],
  ["Calypso Rum","Drinks"],["Bastion Security","Industry"],["Opal Jewellers","Luxury"],
  ["Summit Construction","Industry"],["Fjord Seafood","Food"],
]);

const MAIN_TIERS=Object.freeze([
  {id:"entry",annual:[0.55,0.85],required:0.12,objective:"points",penalty:0},
  {id:"regional",annual:[0.85,1.25],required:0.25,objective:"points",penalty:10},
  {id:"national",annual:[1.25,1.75],required:0.36,objective:"top_10",penalty:15},
  {id:"international",annual:[1.75,2.4],required:0.50,objective:"top_6",penalty:20},
]);
const SECONDARY_TIERS=Object.freeze([
  {id:"entry",annual:[0.15,0.28],required:0.08,objective:"branding",penalty:0},
  {id:"regional",annual:[0.28,0.45],required:0.18,objective:"branding",penalty:0},
  {id:"national",annual:[0.45,0.70],required:0.30,objective:"points",penalty:10},
]);

function generatedOffer(gs,year,name,industry,kind,tierRow,eraScale){
  const id=`gen_${year}_${name.toLowerCase().replace(/[^a-z0-9]+/g,"_")}`;
  const [lo,hi]=tierRow.annual;
  const annual=round((lo+(hi-lo)*unit(`${id}|value`))*1_000_000*eraScale,10_000);
  const upfront=round(annual*0.10,5_000);
  return {
    sponsor_id:id,
    sponsor_name:name,
    industry,
    sponsor_reputation:kind==="main"?"Main":"Secondary",
    type:kind,
    start_year:Number(year),
    end_year:Number(year),
    anual_income:annual,
    cash_upfront:upfront,
    monthly_fee:Math.round((annual-upfront)/12),
    objective_type:tierRow.objective,
    penalties:tierRow.penalty?`-${tierRow.penalty}% if no ${tierRow.objective==="top_10"?"top 10":tierRow.objective==="top_6"?"top 6":"points"}`:"none",
    bonus_win:round(annual*0.20,5_000),
    bonus_podium:round(annual*0.08,5_000),
    bonus_championship:round(annual*0.40,10_000),
    required_score:tierRow.required,
    market_tier:tierRow.id,
    generated:true,
  };
}

/** Sponsor ids already under contract with any team this season. */
export function takenSponsorIds(gs,year){
  return new Set(
    rows(gs?.sponsorsContracts)
      .filter((sp)=>sponsorIsActiveInYear(sp,year))
      .map((sp)=>text(pick(sp,["sponsor_id","id","sponsor_name","name"],"")))
      .filter(Boolean)
  );
}

/**
 * Fictional partners for the season: every tier is always on offer, so a
 * team with no sponsors (or a weak Commercial Score) can start somewhere.
 */
export function generatedSponsorOffers(gs,year,{taken=takenSponsorIds(gs,year)}={}){
  const eraScale=sponsorEraScale(gs,year);
  const order=FICTIONAL_PARTNERS
    .map((row,index)=>({row,key:hash(`${year}|${row[0]}|${index}`)}))
    .sort((a,b)=>a.key-b.key)
    .map((item)=>item.row);
  const offers=[];
  let cursor=0;
  const add=(kind,tierRow,copies)=>{
    for(let i=0;i<copies&&cursor<order.length;i+=1){
      const [name,industry]=order[cursor];
      cursor+=1;
      const offer=generatedOffer(gs,year,name,industry,kind,tierRow,eraScale);
      if(!taken.has(offer.sponsor_id))offers.push(offer);
    }
  };
  // Five of each main tier and five of each secondary tier: enough for a
  // full grid of AI teams and the player to find partners.
  for(const tierRow of MAIN_TIERS)add("main",tierRow,5);
  for(const tierRow of SECONDARY_TIERS)add("secondary",tierRow,5);
  return offers;
}

/** Catalogue sponsors with real terms that are active this season. */
export function catalogueSponsorOffers(catalog,year){
  return rows(catalog).filter((sp)=>{
    if(sponsorAnnualValue(sp)<=0)return false;
    const from=num(pick(sp,["start_year","from_year"],-Infinity),-Infinity);
    const to=num(pick(sp,["end_year","to_year"],Infinity),Infinity);
    return Number(year)>=from&&Number(year)<=to;
  });
}

/** The market a team sees: historical sponsors of the era first, then the generated partners. */
export function sponsorMarketOffers(catalog,gs,{year=gs?.activeYear}={}){
  const taken=takenSponsorIds(gs,year);
  const historical=catalogueSponsorOffers(catalog,year)
    .filter((sp)=>!taken.has(text(pick(sp,["sponsor_id","id","sponsor_name","name"],""))));
  return [...historical,...generatedSponsorOffers(gs,year,{taken})];
}

/**
 * AI teams with no main sponsor this season sign the best partners their
 * Commercial Score allows: one main deal and secondary deals up to two.
 */
export function aiSponsorSignings(gs,teamId,year,{taken=takenSponsorIds(gs,year)}={}){
  const active=rows(gs?.sponsorsContracts).filter((sp)=>
    text(pick(sp,["team_id"],""))===text(teamId)&&sponsorIsActiveInYear(sp,year)
  );
  // A team that already has a main sponsor keeps its historical line-up.
  if(active.some((sp)=>sponsorTier(sp)==="main"))return [];
  const secondaryCount=active.filter((sp)=>sponsorTier(sp)!=="main").length;

  const score=teamCommercialProfile(gs,teamId).score;
  const offers=generatedSponsorOffers(gs,year,{taken})
    .filter((sp)=>num(sp.required_score,1)<=score)
    .sort((a,b)=>sponsorAnnualValue(b)-sponsorAnnualValue(a));
  const signed=[];
  const pickOffer=(kind)=>{
    const offer=offers.find((sp)=>sp.type===kind&&!taken.has(sp.sponsor_id));
    if(!offer)return;
    taken.add(offer.sponsor_id);
    signed.push({
      ...offer,
      year:Number(year),
      team_id:text(teamId),
      start_date:`${year}-01-01`,
      end_date:`${year}-12-31`,
      annual_income:offer.anual_income,
      satisfaction:70,
      status:"active",
      signed_by:"ai",
    });
  };
  pickOffer("main");
  for(let i=secondaryCount;i<2;i+=1)pickOffer("secondary");
  return signed;
}
