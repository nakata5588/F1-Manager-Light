// src/components/history/HallOfFamePanels.jsx
// Records, Hall of Fame and "Your career" tabs of the Champions page.
import React,{useMemo,useState} from "react";
import {Award,Crown,Star,TrendingUp,Briefcase} from "lucide-react";
import {DriverPortrait,TeamLogo} from "../entity/EntityVisuals.jsx";
import {
  HALL_OF_FAME_THRESHOLD,
  allTimeRecords,
  careerTotals,
  hallOfFameContenders,
  hallOfFameMembers,
  playerCareerSummary,
} from "../../domain/hallOfFame.js";

const rows=(v)=>Array.isArray(v)?v:[];

function useHallOfFame(gs){
  const totals=useMemo(()=>careerTotals(gs),[
    gs?.dbDriverHistory,gs?.driverHistory,gs?.results,gs?.historySeasons,gs?.dbHistoricalChampionships,
    gs?.drivers,gs?.teams,gs?.careerMeta?.sourceSeason,gs?.activeYear,gs?.standings,gs?.calendar,
  ]);
  return totals;
}

function Badge({children,tone="sky"}){
  const tones={
    sky:"border-sky-400/30 bg-sky-400/10 text-sky-300",
    amber:"border-amber-400/30 bg-amber-400/10 text-amber-300",
    emerald:"border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
    slate:"border-white/10 bg-white/5 text-slate-300",
  };
  return <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${tones[tone]||tones.slate}`}>{children}</span>;
}

function Entity({kind,id,name,year}){
  if(kind==="team"){
    return (
      <button type="button" data-entity="team" data-id={id} className="flex min-w-0 items-center gap-2 text-left hover:underline">
        <TeamLogo teamId={id} name={name} year={year} size="h-6 w-6" className="shrink-0 p-0.5"/>
        <span className="truncate">{name}</span>
      </button>
    );
  }
  return (
    <button type="button" data-entity="driver" data-id={id} className="flex min-w-0 items-center gap-2 text-left hover:underline">
      <DriverPortrait driver={{driver_id:id,display_name:name}} year={year} size="h-6 w-6" className="shrink-0"/>
      <span className="truncate">{name}</span>
    </button>
  );
}

function RecordCard({record}){
  const top=rows(record.top);
  const kind=record.kind;
  return (
    <section className="overflow-hidden rounded-xl border border-white/10 bg-[#0b0e14]">
      <div className="flex items-start justify-between gap-2 border-b border-white/10 px-4 py-3">
        <div>
          <div className="text-sm font-semibold text-white">{record.label}</div>
          {record.holder_at_start&&record.broken_in_career?(
            <div className="mt-0.5 text-[11px] text-slate-400">
              At the start of the career: {record.holder_at_start.name} {record.holder_at_start.value}
              {record.holder_at_start.year?` (${record.holder_at_start.year})`:""}
            </div>
          ):null}
        </div>
        {record.broken_in_career?<Badge tone="amber">New in your career</Badge>:null}
      </div>
      {top.length?(
        <ol className="divide-y divide-white/5">
          {top.map((row,index)=>(
            <li key={`${row.id}-${row.year??""}-${index}`} className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2 px-4 py-2 text-sm">
              <span className={`text-xs font-bold tabular-nums ${index===0?"text-amber-300":"text-slate-500"}`}>{index+1}</span>
              <div className="flex min-w-0 items-center gap-2 text-slate-200">
                <Entity kind={kind} id={row.id} name={row.name} year={row.year??row.last_year}/>
                {row.year?<span className="shrink-0 text-xs text-slate-500">{row.year}</span>:null}
                {row.active?<Badge tone="emerald">Active</Badge>:null}
                {row.career?<Badge tone="sky">Career</Badge>:null}
              </div>
              <div className="text-right tabular-nums">
                <span className="font-semibold text-white">{row.value}</span>
                {row.career_value>0?<span className="ml-1.5 text-[11px] text-sky-300">+{row.career_value}</span>:null}
              </div>
            </li>
          ))}
        </ol>
      ):<div className="px-4 py-4 text-xs text-slate-500">No data for this record yet.</div>}
    </section>
  );
}

export function RecordsPanel({gs}){
  const totals=useHallOfFame(gs);
  const records=useMemo(()=>allTimeRecords(gs,{totals,limit:10}),[gs,totals]);
  const [group,setGroup]=useState("drivers");
  const groups=[["drivers","Drivers"],["teams","Constructors"],["seasons","Single season"]];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b0e14] px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-white"><TrendingUp size={15}/>All-time records</div>
          <div className="mt-0.5 text-xs text-slate-400">
            Real history up to {records.source_season-1}, then your career world. <span className="text-sky-300">+n</span> is what was added in your career.
          </div>
        </div>
        <div className="flex rounded-lg border border-white/10 bg-black/20 p-1">
          {groups.map(([id,label])=>(
            <button key={id} onClick={()=>setGroup(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${group===id?"bg-white text-black":"text-slate-300 hover:text-white"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {rows(records[group]).map((record)=><RecordCard key={record.key} record={record}/>)}
      </div>
    </div>
  );
}

function MemberRow({member}){
  return (
    <div className="grid grid-cols-[minmax(220px,1fr)_70px_60px_60px_60px_70px_110px] items-center gap-3 px-4 py-2.5 text-sm transition hover:bg-white/[0.025]">
      <div className="flex min-w-0 items-center gap-3">
        <DriverPortrait driver={{driver_id:member.id,display_name:member.name}} year={member.last_year} size="h-10 w-10" className="shrink-0"/>
        <div className="min-w-0">
          <button type="button" data-entity="driver" data-id={member.id} className="truncate text-left font-semibold text-slate-100 hover:underline">{member.name}</button>
          <div className="mt-0.5 truncate text-[11px] text-slate-400">
            {member.first_year}–{member.last_year}
            {member.title_years.length?` · Champion ${member.title_years.join(", ")}`:""}
          </div>
        </div>
      </div>
      <div className="text-right tabular-nums text-slate-100">{member.titles}</div>
      <div className="text-right tabular-nums text-slate-100">{member.wins}</div>
      <div className="text-right tabular-nums text-slate-300">{member.podiums}</div>
      <div className="text-right tabular-nums text-slate-300">{member.poles}</div>
      <div className="text-right font-semibold tabular-nums text-amber-300">{member.score}</div>
      <div className="text-right">
        {member.inducted_in_career?<Badge tone="sky">Inducted {member.inducted}</Badge>:<span className="text-xs text-slate-500">Class of {member.inducted}</span>}
      </div>
    </div>
  );
}

export function HallOfFamePanel({gs}){
  const totals=useHallOfFame(gs);
  const members=useMemo(()=>hallOfFameMembers(gs,{totals}),[gs,totals]);
  const contenders=useMemo(()=>hallOfFameContenders(gs,{totals,limit:8}),[gs,totals]);
  const [filter,setFilter]=useState("all");
  const careerMembers=members.filter((m)=>m.inducted_in_career);
  const visible=filter==="career"?careerMembers:members;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b0e14] px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-white"><Crown size={15}/>Hall of Fame</div>
          <div className="mt-0.5 text-xs text-slate-400">
            Retired drivers with a score of {HALL_OF_FAME_THRESHOLD} or more (title 12, win 1.5, pole 0.5, podium 0.4).
            {` ${members.length} members · ${careerMembers.length} inducted during your career.`}
          </div>
        </div>
        <div className="flex rounded-lg border border-white/10 bg-black/20 p-1">
          {[["all","All members"],["career","Inducted in your career"]].map(([id,label])=>(
            <button key={id} onClick={()=>setFilter(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${filter===id?"bg-white text-black":"text-slate-300 hover:text-white"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {contenders.length?(
        <section className="rounded-xl border border-white/10 bg-[#0b0e14] px-4 py-3">
          <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500"><Star size={13}/>On their way in (racing now or just retired)</div>
          <div className="flex flex-wrap gap-2">
            {contenders.map((c)=>(
              <button key={c.id} type="button" data-entity="driver" data-id={c.id}
                className={`rounded-lg border px-3 py-1.5 text-xs ${c.eligible?"border-amber-400/30 bg-amber-400/10 text-amber-200":"border-white/10 bg-white/5 text-slate-300"} hover:underline`}>
                {c.name} <span className="tabular-nums opacity-80">{c.score}</span>
              </button>
            ))}
          </div>
        </section>
      ):null}

      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0b0e14]">
        <div className="grid grid-cols-[minmax(220px,1fr)_70px_60px_60px_60px_70px_110px] gap-3 border-b border-white/10 bg-white/[0.04] px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          <div>Driver</div><div className="text-right">Titles</div><div className="text-right">Wins</div>
          <div className="text-right">Podiums</div><div className="text-right">Poles</div><div className="text-right">Score</div><div className="text-right">Inducted</div>
        </div>
        <div className="divide-y divide-white/10">
          {visible.length?visible.map((m)=><MemberRow key={m.id} member={m}/>)
            :<div className="px-4 py-6 text-sm text-slate-500">No driver has been inducted during your career yet.</div>}
        </div>
      </div>
    </div>
  );
}

export function CareerPanel({gs}){
  const summary=useMemo(()=>playerCareerSummary(gs),[gs?.results,gs?.historySeasons,gs?.team,gs?.standings,gs?.activeYear,gs?.calendar,gs?.dbHistoricalChampionships]);
  const t=summary.totals;
  const stats=[
    ["Seasons",t.seasons],["Grands Prix",t.races],["Wins",t.wins],["Podiums",t.podiums],["Poles",t.poles],
    ["Constructors' titles",t.constructors_titles],["Drivers' titles",t.drivers_titles],
    ["Best constructors' finish",t.best_position?`P${t.best_position}`:"—"],
  ];
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-white/10 bg-[#0b0e14] px-4 py-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-white"><Briefcase size={15}/>{summary.manager?`${summary.manager} — career record`:"Your career record"}</div>
        <div className="mt-0.5 text-xs text-slate-400">Every season you have run a team since {summary.source_season}.</div>
        <div className="mt-3 grid gap-px overflow-hidden rounded-lg bg-white/10 sm:grid-cols-4">
          {stats.map(([label,value])=>(
            <div key={label} className="bg-[#0b0e14] px-3 py-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
              <div className="mt-1 text-lg font-bold tabular-nums text-white">{value}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0b0e14]">
        <div className="grid grid-cols-[70px_minmax(180px,1fr)_60px_60px_70px_60px_70px_minmax(140px,auto)] gap-3 border-b border-white/10 bg-white/[0.04] px-4 py-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          <div>Season</div><div>Team</div><div className="text-right">GPs</div><div className="text-right">Wins</div>
          <div className="text-right">Podiums</div><div className="text-right">Poles</div><div className="text-right">Pos.</div><div>Titles</div>
        </div>
        <div className="divide-y divide-white/10">
          {summary.seasons.slice().reverse().map((s)=>(
            <div key={s.year} className="grid grid-cols-[70px_minmax(180px,1fr)_60px_60px_70px_60px_70px_minmax(140px,auto)] items-center gap-3 px-4 py-2.5 text-sm">
              <div className="font-bold text-white">{s.year}{s.complete?"":<span className="ml-1 text-[10px] font-normal text-slate-500">live</span>}</div>
              <div className="min-w-0 text-slate-200"><Entity kind="team" id={s.team_id} name={s.team_name} year={s.year}/></div>
              <div className="text-right tabular-nums">{s.races}</div>
              <div className="text-right tabular-nums">{s.wins}</div>
              <div className="text-right tabular-nums">{s.podiums}</div>
              <div className="text-right tabular-nums">{s.poles}</div>
              <div className="text-right tabular-nums">{s.position?`P${s.position}`:"—"}</div>
              <div className="flex flex-wrap gap-1">
                {s.constructors_title?<Badge tone="amber"><Award size={10} className="mr-1 inline"/>Constructors</Badge>:null}
                {s.drivers_title?<Badge tone="amber">Drivers · {s.drivers_title}</Badge>:null}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
