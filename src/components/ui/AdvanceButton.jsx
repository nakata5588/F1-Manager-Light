// src/components/ui/AdvanceButton.jsx
// "Advance" moves the calendar one day. "Continue" keeps advancing day by day
// until something needs the manager: a race weekend, the season review, or a
// new message that asks for a decision (contract replies, deadlines, finished
// projects...). Routine reports never stop it. Clicking again stops it.
import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "./button";
import { useGame } from "../../state/GameStore";
import { advanceStopReason } from "../../domain/advanceStops.js";
import { pendingFirstSteps } from "../../domain/firstSteps.js";

// A safety net: Continue never runs more than this many days in one go.
const MAX_CONTINUE_DAYS = 120;

export default function AdvanceButton({
  className = "",
  style,
  size = "sm",
  children,
  title = "Advance one day",
  onDone,        // opcional: callback(res) quando terminar
  ...rest
}) {
  const { advanceOneDayUntilBreak, pushToast } = useGame();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [daysDone, setDaysDone] = useState(0);
  const stopRef = useRef(false);

  const reportFailure = (err) => {
    console.error("[Advance] FAILED:", err);
    pushToast?.({
      title: "Advance failed",
      description: String(err?.message||err||"A daily subsystem failed."),
      type: "error",
      ttl: 7000,
    });
  };

  // Before the first race weekend of a career, remind the manager of the
  // first steps still open.
  const remindFirstSteps = (res) => {
    if (res?.breakReason !== "race_weekend") return;
    const pending = pendingFirstSteps(useGame.getState().gameState);
    if (!pending.length) return;
    pushToast?.({
      title: `${pending.length} first step${pending.length===1?"":"s"} still open`,
      description: pending.map((item)=>item.title).join(" · "),
      type: "warn",
      ttl: 6000,
    });
  };

  const afterBreak = (res) => {
    remindFirstSteps(res);
    if (res?.breakReason === "race_weekend") navigate("/RaceWeekend");
    onDone?.(res);
  };

  const handleClick = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (busy || running) return;

    if (typeof advanceOneDayUntilBreak !== "function") {
      console.error("[AdvanceButton] advanceOneDayUntilBreak is not available from useGame()");
      return;
    }

    setBusy(true);
    try {
      const res = await advanceOneDayUntilBreak();
      afterBreak(res);
    } catch (err) {
      reportFailure(err);
    } finally {
      setBusy(false);
    }
  };

  const handleContinue = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (running) {
      stopRef.current = true;
      return;
    }
    if (busy || typeof advanceOneDayUntilBreak !== "function") return;

    stopRef.current = false;
    setRunning(true);
    setDaysDone(0);
    let stop = null;
    let res = null;
    let days = 0;
    try {
      while (days < MAX_CONTINUE_DAYS && !stopRef.current) {
        const before = useGame.getState().gameState;
        res = await advanceOneDayUntilBreak();
        const after = useGame.getState().gameState;
        days += 1;
        setDaysDone(days);
        stop = advanceStopReason(before, after, res);
        if (stop) break;
        if (res?.newDate && res?.oldDate && res.newDate === res.oldDate) break;
        // Let React paint the new date between days.
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      if (stop?.reason === "inbox") {
        pushToast?.({
          title: stop.count > 1 ? `${stop.count} messages need you` : "A message needs you",
          description: stop.label,
          type: "info",
          ttl: 5000,
        });
        navigate("/Inbox");
      }
      afterBreak(res);
    } catch (err) {
      reportFailure(err);
    } finally {
      setRunning(false);
      stopRef.current = false;
    }
  };

  return (
    <span className="inline-flex items-center gap-1">
      <Button
        type="button"
        size={size}
        onClick={handleClick}
        disabled={busy || running}
        aria-busy={busy ? "true" : "false"}
        className={className}
        style={style}
        title={title}
        {...rest}
      >
        {busy ? "Advancing…" : (children ?? "Advance")}
      </Button>
      <Button
        type="button"
        size={size}
        onClick={handleContinue}
        disabled={busy}
        aria-busy={running ? "true" : "false"}
        className={className}
        style={style}
        title={running ? "Stop advancing" : "Advance until something needs you (race weekend, decision, deadline)"}
      >
        {running ? `Stop · day ${daysDone}` : "Continue ▸▸"}
      </Button>
    </span>
  );
}
