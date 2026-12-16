// src/components/home/CommercialRightsCard.jsx
// TV and commercial rights on the Finances page (domain/commercialRights.js):
// what this season pays and why, what has been paid, and what the current
// constructors' position is worth next season.
import React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { useGame } from "@/state/GameStore";
import {
  COMMERCIAL_RIGHTS_FIRST_YEAR,
  commercialRightsApply,
  commercialRightsForSeason,
  commercialRightsLabel,
  constructorsFundShare,
} from "@/domain/commercialRights.js";

const money=(value)=>"$"+Math.round(Number(value)||0).toLocaleString("en-US");

function currentPosition(gs,teamId){
  const teams=(Array.isArray(gs?.standings?.teams)?gs.standings.teams:[])
    .slice()
    .sort((a,b)=>(Number(a?.position)||999)-(Number(b?.position)||999)||(Number(b?.points)||0)-(Number(a?.points)||0));
  const index=teams.findIndex((row)=>String(row?.team_id??row?.id??"")===String(teamId));
  return index>=0?{position:index+1,fieldSize:teams.length}:null;
}

export default function CommercialRightsCard(){
  const gs=useGame((s)=>s.gameState);
  const teamId=String(gs?.team?.team_id??gs?.team?.id??"");
  if(!teamId)return null;
  const year=Number(gs?.activeYear)||1980;
  const rights=commercialRightsForSeason(gs,teamId,year);
  const paid=(Array.isArray(gs?.financeLog)?gs.financeLog:[])
    .filter((row)=>row?.category==="Commercial Rights"&&String(row?.dateISO??row?.date??"").slice(0,4)===String(year))
    .reduce((sum,row)=>sum+(Number(row?.amount)||0),0);
  const now=currentPosition(gs,teamId);
  const nextYear=year+1;
  const nextValue=now?constructorsFundShare(gs,commercialRightsApply(nextYear)?nextYear:year,now.position,now.fieldSize):null;

  return <Card className="!bg-[#12141c] !border-white/10 !text-slate-100">
    <CardContent className="p-4">
      <div className="text-sm text-slate-400 mb-1">TV and commercial rights</div>
      {rights.applies?<>
        <div className="text-lg font-semibold">{money(rights.annual)} <span className="text-sm font-normal text-slate-400">this season · {money(rights.monthly)} a month</span></div>
        <div className="mt-1 text-xs text-slate-400">For {commercialRightsLabel(rights)}{rights.source==="historical"?" (real championship)":""}. Paid so far: {money(paid)}.</div>
      </>:<>
        <div className="text-sm">No shared TV rights before {COMMERCIAL_RIGHTS_FIRST_YEAR}: the constructors' prize fund is paid at the end of the season for the final position.</div>
      </>}
      {now&&<div className="mt-2 border-t border-white/10 pt-2 text-xs text-slate-300">
        {commercialRightsApply(nextYear)
          ?<>Current P{now.position} of {now.fieldSize} is worth {money(nextValue)} in commercial rights for {nextYear}, paid monthly.</>
          :<>Current P{now.position} of {now.fieldSize} would pay {money(nextValue)} from the prize fund at the end of {year}.</>}
      </div>}
    </CardContent>
  </Card>;
}
