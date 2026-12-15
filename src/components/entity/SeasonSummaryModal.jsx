// src/components/entity/SeasonSummaryModal.jsx
// End-of-season review. Opens after the last Grand Prix and again on
// 31 December: the next season starts only from here, once the player has
// seen the final standings, the Board and sponsor objectives, the year's
// finances, how the drivers did, the decisions still open and the rule
// changes for next year.
import React from "react";
import { useNavigate } from "react-router-dom";
import { useGame } from "@/state/GameStore";
import { seasonReview } from "@/domain/seasonReview.js";

const TABS=[
  {id:"overview",label:"Season"},
  {id:"finance",label:"Finances"},
  {id:"drivers",label:"Drivers"},
  {id:"next",label:"Next season"},
];

const money=(value)=>{
  const n=Number(value)||0;
  const sign=n<0?"-":"";
  const abs=Math.abs(n);
  if(abs>=1_000_000)return `${sign}$${(abs/1_000_000).toFixed(2)}M`;
  if(abs>=1_000)return `${sign}$${Math.round(abs/1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
};
const ordinal=(n)=>n?`P${n}`:"—";

function Section({title,children,right=null}){
  return <section className="rounded-lg border border-white/10 bg-[#12141c] p-4">
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h3 className="text-sm font-semibold uppercase tracking-[0.12em] text-slate-300">{title}</h3>
      {right}
    </div>
    {children}
  </section>;
}

function Status({ok,okText="Met",failText="Missed"}){
  return <span className={"rounded px-2 py-0.5 text-[11px] font-bold "+(ok?"bg-emerald-500/15 text-emerald-300":"bg-rose-500/15 text-rose-300")}>{ok?okText:failText}</span>;
}

function StandingsList({rows,nameOf,highlight}){
  if(!rows.length)return <p className="text-sm text-slate-500">No results recorded.</p>;
  return <ol className="space-y-1 text-sm">
    {rows.map((row,index)=>{
      const mine=highlight(row);
      return <li key={index} className={"grid grid-cols-[3ch_1fr_auto] gap-3 rounded px-2 py-0.5 "+(mine?"bg-cyan-400/10 text-cyan-100":"text-slate-200")}>
        <span className="tabular-nums text-slate-500">{row.position??index+1}</span>
        <span className="truncate">{nameOf(row)}</span>
        <span className="tabular-nums font-medium">{row.points??0} pts</span>
      </li>;
    })}
  </ol>;
}

function Overview({review,gameState}){
  const team=review.team;
  return <div className="space-y-4">
    {team?<div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {[
        ["Constructors",team.position?`${ordinal(team.position)} of ${team.fieldSize}`:"—"],
        ["Points",team.points],
        ["Wins",team.wins],
        ["Podiums",team.podiums],
        ["Board confidence",review.board?`${review.board.confidence}%`:"—"],
      ].map(([label,value])=><div key={label} className="rounded-lg border border-white/10 bg-[#171a23] p-3">
        <div className="text-[11px] uppercase tracking-[0.12em] text-slate-500">{label}</div>
        <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      </div>)}
    </div>:null}

    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {review.board?<Section title="Board objectives" right={<span className="text-xs text-slate-400">{review.board.expectation}</span>}>
        <ul className="space-y-2 text-sm">
          {review.board.objectives.map((o)=><li key={o.title} className="flex items-start justify-between gap-3">
            <div><div className="text-slate-100">{o.title}</div><div className="text-xs text-slate-500">{o.desc}</div></div>
            <Status ok={o.met}/>
          </li>)}
        </ul>
      </Section>:null}
      <Section title="Sponsor objectives">
        {review.sponsors.length?<ul className="space-y-2 text-sm">
          {review.sponsors.map((sp)=><li key={sp.name} className="flex items-start justify-between gap-3">
            <div>
              <div className="text-slate-100">{sp.name}</div>
              <div className="text-xs text-slate-500">
                {sp.objective} · {money(sp.annual)}/year · {sp.expires?"deal ends now":`runs to ${sp.endYear}`}
                {!sp.met&&sp.penalty?` · penalty ${money(sp.penalty)}`:""}
              </div>
            </div>
            <Status ok={sp.met}/>
          </li>)}
        </ul>:<p className="text-sm text-slate-500">No sponsor deals this season.</p>}
      </Section>
    </div>

    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Section title="Drivers' championship">
        <StandingsList rows={review.standings.drivers} nameOf={(d)=>d.name??d.display_name??d.driver_id}
          highlight={(d)=>review.drivers.some((mine)=>mine.driver_id===String(d.driver_id))}/>
      </Section>
      <Section title="Constructors' championship">
        <StandingsList rows={review.standings.teams} nameOf={(t)=>t.team_name??t.name??t.team_id}
          highlight={(t)=>String(t.team_id)===String(gameState?.team?.team_id??"")}/>
      </Section>
    </div>
  </div>;
}

function Finance({finance}){
  if(!finance)return <p className="text-sm text-slate-500">No team finances this season.</p>;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      {[
        ["Opening balance",finance.opening],
        ["Income",finance.income],
        ["Spending",-finance.expense],
        ["Net",finance.net],
        ["Closing balance",finance.balance],
      ].map(([label,value])=><div key={label} className="rounded-lg border border-white/10 bg-[#171a23] p-3">
        <div className="text-[11px] uppercase tracking-[0.12em] text-slate-500">{label}</div>
        <div className={"mt-1 text-lg font-semibold tabular-nums "+(value<0?"text-rose-300":"")}>{money(value)}</div>
      </div>)}
    </div>
    <Section title="Biggest items">
      {finance.lines.length?<table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-500"><th className="pb-1 font-medium">Category</th><th className="pb-1 text-right font-medium">Income</th><th className="pb-1 text-right font-medium">Spending</th></tr></thead>
        <tbody>
          {finance.lines.map((line)=><tr key={line.category} className="border-t border-white/5">
            <td className="py-1 text-slate-200">{line.category}</td>
            <td className="py-1 text-right tabular-nums text-emerald-300">{line.income?money(line.income):""}</td>
            <td className="py-1 text-right tabular-nums text-rose-300">{line.expense?money(-line.expense):""}</td>
          </tr>)}
        </tbody>
      </table>:<p className="text-sm text-slate-500">No transactions recorded this season.</p>}
    </Section>
  </div>;
}

function Drivers({drivers}){
  if(!drivers.length)return <p className="text-sm text-slate-500">No race drivers this season.</p>;
  return <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
    {drivers.map((d)=><Section key={d.driver_id} title={d.name} right={<span className="text-xs text-slate-400">{d.position?`${ordinal(d.position)} in the championship`:""}</span>}>
      <dl className="grid grid-cols-3 gap-3 text-sm">
        {[
          ["Points",d.points],
          ["Starts",d.starts],
          ["Best finish",d.best?ordinal(d.best):"—"],
          ["Wins",d.wins],
          ["Podiums",d.podiums],
          ["Retirements",d.dnfs],
        ].map(([label,value])=><div key={label}>
          <dt className="text-[11px] uppercase tracking-[0.1em] text-slate-500">{label}</dt>
          <dd className="tabular-nums text-slate-100">{value}</dd>
        </div>)}
      </dl>
      <div className="mt-3 border-t border-white/10 pt-2 text-xs text-slate-400">
        {d.currentAbility!=null?`Current ability ${d.currentAbility.toFixed(1)}. `:""}
        {d.attributeChanges
          ?`Attributes changed ${d.attributeChanges} time${d.attributeChanges===1?"":"s"} this year (net ${d.attributeDelta>0?"+":""}${d.attributeDelta.toFixed(2)}).`
          :"No attribute changes recorded this year."}
      </div>
    </Section>)}
  </div>;
}

const SEVERITY_STYLE={
  critical:"border-rose-400/40 bg-rose-500/10",
  warning:"border-amber-300/30 bg-amber-400/10",
  info:"border-white/10 bg-[#171a23]",
};

function NextSeason({review,onOpen}){
  return <div className="space-y-4">
    <Section title={`Decisions before ${review.nextYear}`}>
      {review.pending.length?<ul className="space-y-2">
        {review.pending.map((item)=><li key={item.id} className={"flex items-start justify-between gap-3 rounded-lg border p-3 "+(SEVERITY_STYLE[item.severity]||SEVERITY_STYLE.info)}>
          <div>
            <div className="text-sm font-medium text-slate-100">{item.title}</div>
            <div className="text-xs text-slate-400">{item.detail}</div>
          </div>
          {item.route?<button type="button" onClick={()=>onOpen(item.route)} className="shrink-0 rounded border border-white/15 px-2 py-1 text-xs text-slate-200 hover:bg-white/10">Open</button>:null}
        </li>)}
      </ul>:<p className="text-sm text-emerald-300">Nothing pending: the team is ready for {review.nextYear}.</p>}
    </Section>

    <Section title={`Rule changes for ${review.nextYear}`}>
      {review.regulations.length?<ul className="space-y-2 text-sm">
        {review.regulations.map((c,index)=><li key={index} className="rounded border border-white/5 bg-[#171a23] p-2">
          <div className="text-slate-100"><span className="text-slate-500">{c.area} · </span>{c.title}</div>
          {c.from||c.to?<div className="font-mono text-xs text-slate-300">{c.from} → {c.to}</div>:null}
          {c.impact?<div className="text-xs text-slate-400">{c.impact}</div>:null}
        </li>)}
      </ul>:<p className="text-sm text-slate-400">No rule changes: this year's car and rules carry over.</p>}
    </Section>

    <Section title="Where next season comes from">
      <ul className="space-y-1 text-sm">
        {review.dataSources.map((row)=><li key={row.item} className="flex items-start justify-between gap-3">
          <div><span className="text-slate-100">{row.item}</span><span className="text-xs text-slate-400"> — {row.detail}</span></div>
          <span className={"rounded px-2 py-0.5 text-[11px] font-bold "+(row.source==="data"?"bg-emerald-500/15 text-emerald-300":"bg-amber-400/15 text-amber-200")}>{row.source==="data"?"Historical data":"Generated"}</span>
        </li>)}
      </ul>
    </Section>
  </div>;
}

export default function SeasonSummaryModal() {
  const { gameState, setGameState, rolloverSeason } = useGame();
  const navigate=useNavigate();
  const [rolloverBusy,setRolloverBusy]=React.useState(false);
  const [rolloverError,setRolloverError]=React.useState("");
  const [tab,setTab]=React.useState("overview");
  const [confirmCritical,setConfirmCritical]=React.useState(false);

  const visible = Boolean(gameState?.showSeasonSummary);
  const review=React.useMemo(()=>visible?seasonReview(gameState):null,[visible,gameState]);
  if (!visible||!review) return null;

  const year = review.year;
  const nextYear = review.nextYear;
  const critical=review.pending.filter((item)=>item.severity==="critical");

  const close = () => setGameState({ showSeasonSummary: false });
  const openRoute=(route)=>{
    setGameState({ showSeasonSummary: false });
    navigate(route);
  };

  const onStartNextSeason = async () => {
    if(rolloverBusy)return;
    if(critical.length&&!confirmCritical){
      setConfirmCritical(true);
      setTab("next");
      return;
    }
    setRolloverBusy(true);
    setRolloverError("");
    try{
      const result=await rolloverSeason(nextYear);
      if(result?.ok===false){
        setRolloverError(String(result?.error?.message||result?.error||"The next season could not be created."));
        return;
      }
      setGameState({ showSeasonSummary: false });
      setConfirmCritical(false);
      setTab("overview");
    }finally{
      setRolloverBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/70" onClick={close} aria-hidden="true" />

      <div className="relative z-10 flex max-h-[92vh] w-[min(96vw,1100px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#090b10] text-slate-100 shadow-2xl">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-6 py-4">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-slate-500">Season review</div>
            <h2 className="text-xl font-semibold sm:text-2xl">{review.team?`${review.team.name} · ${year}`:`Season ${year}`}</h2>
          </div>
          <nav className="flex gap-1 rounded-lg border border-white/10 bg-[#12141c] p-1">
            {TABS.map((item)=><button key={item.id} type="button" onClick={()=>setTab(item.id)}
              className={"rounded px-3 py-1 text-sm "+(tab===item.id?"bg-white text-black":"text-slate-300 hover:bg-white/10")}>
              {item.label}{item.id==="next"&&review.pending.length?<span className="ml-1 rounded bg-amber-400/80 px-1 text-[10px] font-bold text-black">{review.pending.length}</span>:null}
            </button>)}
          </nav>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {tab==="overview"?<Overview review={review} gameState={gameState}/>:null}
          {tab==="finance"?<Finance finance={review.finance}/>:null}
          {tab==="drivers"?<Drivers drivers={review.drivers}/>:null}
          {tab==="next"?<NextSeason review={review} onOpen={openRoute}/>:null}
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-white/10 bg-[#0d0f15] px-6 py-4">
          {rolloverError?<div className="mr-auto text-sm text-rose-300">{rolloverError}</div>:null}
          {!rolloverError&&confirmCritical&&critical.length?<div className="mr-auto text-sm text-rose-200">
            {critical.map((item)=>item.title).join(" · ")}. Start {nextYear} anyway?
          </div>:null}
          {!rolloverError&&!confirmCritical?<div className="mr-auto text-xs text-slate-500">
            The calendar stops on 31 December until you start {nextYear} here.
          </div>:null}
          <button type="button" className="rounded-lg bg-white/10 px-4 py-2 text-sm hover:bg-white/15" onClick={close} disabled={rolloverBusy}>
            Close
          </button>
          <button
            type="button"
            className={"rounded-lg px-4 py-2 text-sm font-semibold text-white "+(confirmCritical&&critical.length?"bg-rose-600 hover:bg-rose-700":"bg-blue-600 hover:bg-blue-700")}
            onClick={onStartNextSeason}
            disabled={rolloverBusy}
          >
            {rolloverBusy?`Starting ${nextYear}…`:confirmCritical&&critical.length?`Start ${nextYear} anyway`:`Start ${nextYear}`}
          </button>
        </footer>
      </div>
    </div>
  );
}
