// src/components/home/FirstStepsCard.jsx
// First steps of a new career, on Home until the first Grand Prix.
import React from "react";
import { Link } from "react-router-dom";
import { useGame } from "@/state/GameStore";
import {
  dismissFirstStepsPatch,
  firstStepsChecklist,
  firstStepsPatch,
  firstStepsVisible,
} from "@/domain/firstSteps.js";

export default function FirstStepsCard() {
  const gameState = useGame((s) => s.gameState);
  const setGameState = useGame((s) => s.setGameState);
  const items = React.useMemo(() => firstStepsChecklist(gameState), [gameState]);
  if (!firstStepsVisible(gameState)) return null;

  const doneCount = items.filter((item) => item.done).length;
  const toggle = (item) => {
    if (item.auto) return;
    setGameState(firstStepsPatch(gameState, item.id, !item.done));
  };

  return <section className="mb-4 rounded-xl border border-cyan-300/20 bg-[#12141c] text-slate-100 shadow-lg">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
      <div>
        <div className="text-xs uppercase tracking-[0.18em] text-cyan-300/80">First steps</div>
        <div className="text-sm text-slate-300">Before the first Grand Prix · {doneCount} of {items.length} done</div>
      </div>
      <div className="flex items-center gap-3">
        <div className="h-1.5 w-40 overflow-hidden rounded bg-white/10">
          <div className="h-full bg-cyan-400" style={{ width: `${Math.round((doneCount / items.length) * 100)}%` }}/>
        </div>
        <button type="button" onClick={() => setGameState(dismissFirstStepsPatch(gameState))}
          className="text-xs text-slate-400 hover:text-slate-200">Hide</button>
      </div>
    </div>
    <ul className="grid grid-cols-1 gap-px bg-white/5 md:grid-cols-2 xl:grid-cols-3">
      {items.map((item) => <li key={item.id} className="flex items-start gap-3 bg-[#12141c] px-4 py-3">
        <button
          type="button"
          onClick={() => toggle(item)}
          disabled={item.auto}
          title={item.auto ? "Ticks itself when done" : item.done ? "Mark as not done" : "Mark as done"}
          className={[
            "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs font-bold",
            item.done ? "border-emerald-400 bg-emerald-500/20 text-emerald-300" : "border-white/25 text-transparent hover:border-white/50",
            item.auto ? "cursor-default" : "",
          ].join(" ")}
        >✓</button>
        <div className="min-w-0 flex-1">
          <Link to={item.route} className={"text-sm font-medium hover:underline "+(item.done ? "text-slate-400 line-through" : "text-slate-100")}>{item.title}</Link>
          <div className="text-xs text-slate-500">{item.detail}</div>
        </div>
      </li>)}
    </ul>
  </section>;
}
