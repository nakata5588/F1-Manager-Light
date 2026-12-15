// src/pages/Inbox.jsx
import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useGame } from "@/state/GameStore";
import { useEventStore } from "@/state/EventStore";
import { INBOX_GROUPS, inboxGroup, inboxNeedsAction, inboxPriority } from "@/domain/inboxCategories.js";

const TYPE_STYLES = {
  GP: "bg-cyan-700 text-white",
  BOARD: "bg-rose-700 text-white",
  FINANCE: "bg-purple-700 text-white",
  FINANCES: "bg-purple-700 text-white",
  DEV: "bg-indigo-700 text-white",
  STAFF: "bg-amber-700 text-white",
  CONTRACT: "bg-amber-700 text-white",
  MEDICAL: "bg-orange-700 text-white",
  PR: "bg-fuchsia-700 text-white",
  SCOUTING: "bg-lime-700 text-white",
  HQ: "bg-slate-700 text-white",
  ACADEMY: "bg-teal-700 text-white",
  REGULATIONS: "bg-sky-700 text-white",
  OTHER: "bg-zinc-700 text-white",
};
const CATEGORIES = ["ALL", "GP", "BOARD", "FINANCE", "DEV", "STAFF", "CONTRACT", "MEDICAL", "PR", "SCOUTING", "HQ", "ACADEMY", "REGULATIONS", "OTHER"];

const asDate = (value) => {
  if (!value) return new Date(NaN);
  if (value instanceof Date) return value;
  if (typeof value === "number") return new Date(value);
  const raw = String(value);
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  return new Date(value);
};

function normalizeInbox(gameStateLike, fallbackList, todayISO = "") {
  let raw = Array.isArray(gameStateLike?.inbox) ? gameStateLike.inbox : null;
  if (!raw && Array.isArray(gameStateLike?.events)) raw = gameStateLike.events;
  if (!raw && Array.isArray(gameStateLike?.agenda)) raw = gameStateLike.agenda;
  if (!raw && Array.isArray(fallbackList)) raw = fallbackList;
  if (!Array.isArray(raw)) return [];

  return raw.map((m, i) => {
    const typeRaw = String(m.type || m.category || "OTHER").toUpperCase();
    const type = CATEGORIES.includes(typeRaw) ? typeRaw : "OTHER";
    const date = m.date ?? m.dateISO ?? m.created_at ?? m.createdAt ?? m.when ?? m.ts ?? null;
    return {
      id: String(m.id ?? `MSG_${i}`),
      origin: m.__origin || "save",
      sourceId: String(m.__source_id ?? m.id ?? `MSG_${i}`),
      type,
      title: m.title ?? m.subject ?? m.name ?? m.headline ?? "Untitled",
      body: m.body ?? m.description ?? m.summary ?? "",
      date,
      dateObj: asDate(date),
      unread: m.unread ?? m.is_unread ?? (m.read === false),
      sender: m.sender ?? m.from ?? m.author ?? m.department ?? sourceLabel(type),
      senderRole: m.sender_role ?? m.role ?? m.department ?? "",
      group: inboxGroup(m),
      priority: inboxPriority(m),
      needsAction: inboxNeedsAction(m, todayISO),
      actionRequired: Boolean(m.action_required ?? m.actionRequired ?? m.requires_response ?? m.requiresReply),
      actions: Array.isArray(m.actions)
        ? m.actions.filter((a) => a?.route).map((a, index) => ({
            label: a.label || a.title || `Open item ${index + 1}`,
            route: a.route,
          }))
        : [],
      actionRoute: m.actions?.find?.((a) => a?.route)?.route ?? m.action_route ?? m.route ?? m.href ?? routeForType(type),
      deadline: m.deadline ?? m.due_date ?? m.respond_by ?? null,
      meta: { ...m },
    };
  }).sort((a, b) => (b.dateObj - a.dateObj) || a.title.localeCompare(b.title));
}

function sourceLabel(type) {
  const labels = {
    GP: "Race Engineering",
    BOARD: "The Board",
    FINANCE: "Finance Department",
    DEV: "Technical Department",
    STAFF: "Team Management",
    CONTRACT: "Contract Department",
    MEDICAL: "Medical Team",
    PR: "Communications",
    SCOUTING: "Scouting Department",
    HQ: "Facilities",
    ACADEMY: "Driver Academy",
  };
  return labels[type] || "Team";
}

function routeForType(type) {
  const routes = {
    GP: "/RaceWeekend",
    BOARD: "/Board",
    FINANCE: "/Finances",
    DEV: "/Development",
    STAFF: "/MyStaff",
    CONTRACT: "/MyDrivers",
    MEDICAL: "/MyDrivers",
    PR: null,
    SCOUTING: "/Scouting",
    HQ: "/HQ",
    ACADEMY: "/Academy",
  };
  return routes[type] || null;
}

function dateLabel(dateObj) {
  if (!dateObj || Number.isNaN(dateObj.getTime())) return "Undated";
  return dateObj.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export default function Inbox() {
  const { gameState, setGameState } = useGame();
  const eventNews = useEventStore((s) => s.news);
  const markNewsRead = useEventStore((s) => s.markNewsRead);
  const markAllNewsRead = useEventStore((s) => s.markAllNewsRead);
  const [fallback, setFallback] = useState(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("all");
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [activeId, setActiveId] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const response = await fetch("/data/inbox.json");
        if (!response.ok) return;
        const json = await response.json();
        setFallback(Array.isArray(json) ? json : (Array.isArray(json?.items) ? json.items : null));
      } catch {
        setFallback(null);
      }
    })();
  }, []);

  const combinedInbox = useMemo(() => {
    const base = Array.isArray(gameState?.inbox) ? gameState.inbox.map((m, i) => ({ ...m, __origin: "save", __source_id: m.id ?? i })) : [];
    const news = Array.isArray(eventNews) ? eventNews.map((n, i) => ({
      __origin: "event",
      __source_id: n.id ?? i,
      ...n,
      id: n.id + "_" + (n.ts || n.dateISO || ""),
      type: String(n.type || "OTHER").toUpperCase(),
      title: n.title || n.headline || "Untitled",
      date: n.dateISO || n.ts || null,
      unread: n.unread ?? true,
    })) : [];
    return [...base, ...news];
  }, [gameState?.inbox, eventNews]);

  const items = useMemo(
    () => normalizeInbox({ inbox: combinedInbox }, fallback, gameState?.currentDateISO),
    [combinedInbox, fallback, gameState?.currentDateISO]
  );

  const filtered = useMemo(() => items.filter((m) => {
    if (onlyUnread && !m.unread) return false;
    if (tab === "action" && !m.needsAction) return false;
    if (tab !== "all" && tab !== "action" && m.group !== tab) return false;
    if (query) {
      const q = query.toLowerCase();
      if (!`${m.title} ${m.body} ${m.sender}`.toLowerCase().includes(q)) return false;
    }
    return true;
  }), [items, onlyUnread, tab, query]);

  const tabs = useMemo(() => {
    const count = (predicate) => items.filter(predicate).length;
    return [
      { id: "all", label: "All", unread: count((m) => m.unread) },
      { id: "action", label: "Needs action", unread: count((m) => m.needsAction), alert: true },
      ...INBOX_GROUPS.map((group) => ({ id: group.id, label: group.label, unread: count((m) => m.group === group.id && m.unread) })),
    ];
  }, [items]);
  const actionCount = tabs.find((t) => t.id === "action")?.unread || 0;

  useEffect(() => {
    if (!filtered.length) {
      setActiveId(null);
      return;
    }
    if (!activeId || !filtered.some((m) => m.id === activeId)) setActiveId(filtered[0].id);
  }, [filtered, activeId]);

  const active = filtered.find((m) => m.id === activeId) || filtered[0] || null;
  const unreadCount = items.filter((m) => m.unread).length;

  function markRead(message) {
    if (!message) return;
    if (message.origin === "event") {
      markNewsRead?.(message.sourceId);
      return;
    }
    const base = Array.isArray(gameState?.inbox) ? gameState.inbox : [];
    if (!base.some((msg) => String(msg.id) === String(message.sourceId))) return;
    setGameState({
      inbox: base.map((msg) => String(msg.id) === String(message.sourceId)
        ? { ...msg, read: true, unread: false, is_unread: false }
        : msg),
    });
  }

  function openItem(message) {
    setActiveId(message.id);
    if (message.unread) markRead(message);
  }

  function markAllRead() {
    const base = Array.isArray(gameState?.inbox) ? gameState.inbox : [];
    setGameState({
      inbox: base.map((msg) => ({ ...msg, read: true, unread: false, is_unread: false })),
    });
    markAllNewsRead?.();
  }

  return (
    <div className="-mx-3 -my-4 md:-mx-5 md:-my-5 min-h-[calc(100vh-4rem)] bg-[#090b10] text-slate-100 p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl md:text-3xl font-semibold">Inbox</h1>
          <p className="text-sm text-slate-400">
            Reports, decisions and warnings generated by your live career state.
          </p>
        </div>
        <div className="flex-1" />
        <div className="text-sm text-muted-foreground">{unreadCount} unread</div>
        <Button variant="outline" onClick={markAllRead} disabled={!unreadCount}>Mark all as read</Button>
      </div>

      <div className="flex flex-wrap gap-1 rounded-xl border border-white/10 bg-[#12141c] p-1">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={[
              "rounded-lg px-3 py-1.5 text-sm transition-colors",
              tab === item.id ? "bg-slate-100 text-slate-950" : "text-slate-300 hover:bg-white/10",
            ].join(" ")}
          >
            {item.label}
            {item.unread ? (
              <span className={[
                "ml-1.5 rounded px-1.5 text-[10px] font-bold",
                item.alert ? "bg-rose-600 text-white" : (tab === item.id ? "bg-slate-300 text-slate-900" : "bg-white/10 text-slate-200"),
              ].join(" ")}>{item.unread}</span>
            ) : null}
          </button>
        ))}
      </div>

      {actionCount && tab !== "action" ? (
        <button
          type="button"
          onClick={() => setTab("action")}
          className="w-full rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2 text-left text-sm text-rose-100 hover:bg-rose-500/15"
        >
          {actionCount} decision{actionCount === 1 ? "" : "s"} waiting for you: replies, deadlines and finished work. Open them ›
        </button>
      ) : null}

      <div className="rounded-xl border border-white/10 bg-[#12141c] shadow-lg p-3">
        <div className="flex flex-col lg:flex-row lg:items-center gap-2">
          <input
            type="search"
            placeholder="Search inbox…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="border border-white/10 bg-[#191c26] text-slate-100 placeholder:text-slate-500 rounded-md px-3 py-2 text-sm flex-1"
          />
          <label className="flex items-center gap-2 px-2 text-sm">
            <input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} />
            Unread only
          </label>
          <Button variant="outline" onClick={() => { setTab("all"); setOnlyUnread(false); setQuery(""); }}>
            Clear filters
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-h-[calc(100vh-12rem)]">
        <section className="xl:col-span-4 rounded-xl border border-white/10 bg-[#12141c] text-slate-100 shadow-lg overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <div className="text-sm font-semibold">Messages</div>
            <div className="text-xs text-slate-400">{filtered.length}</div>
          </div>
          <div className="flex-1 max-h-[calc(100vh-15rem)] overflow-y-auto divide-y divide-white/10">
            {filtered.map((message) => {
              const selected = active?.id === message.id;
              return (
                <button
                  type="button"
                  key={message.id}
                  onClick={() => openItem(message)}
                  className={[
                    "w-full p-3 text-left transition-colors",
                    selected ? "bg-slate-100 text-slate-950" : "hover:bg-slate-900",
                  ].join(" ")}
                >
                  <div className="flex items-start gap-3">
                    <div className={`mt-1 h-2.5 w-2.5 rounded-full shrink-0 ${message.unread ? "bg-cyan-400" : "bg-slate-600"}`} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <div className="font-semibold truncate">{message.sender}</div>
                        {message.needsAction
                          ? <span className="text-[9px] uppercase tracking-wide text-rose-500">Action</span>
                          : null}
                      </div>
                      <div className={`text-sm truncate ${selected ? "text-slate-700" : message.priority === "low" ? "text-slate-400" : "text-slate-200"}`}>{message.title}</div>
                      <div className={`text-xs mt-1 ${selected ? "text-slate-500" : "text-slate-500"}`}>{dateLabel(message.dateObj)}</div>
                    </div>
                  </div>
                </button>
              );
            })}
            {!filtered.length ? <div className="p-5 text-sm text-slate-400">No messages found.</div> : null}
          </div>
        </section>

        <section className="xl:col-span-8 rounded-xl border border-white/10 bg-[#12141c] text-slate-100 shadow-lg overflow-hidden">
          {active ? (
            <>
              <div className="px-5 py-4 border-b border-white/10 flex flex-wrap items-start gap-3">
                <div className="h-12 w-12 rounded-full bg-slate-800 border border-white/10 flex items-center justify-center font-bold text-sm">
                  {String(active.sender || "TM").split(" ").map((x) => x[0]).join("").slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h2 className="text-xl font-semibold">{active.title}</h2>
                  <div className="text-sm text-slate-300">{active.sender}{active.senderRole ? ` · ${active.senderRole}` : ""}</div>
                </div>
                <div className="flex-1" />
                <div className="text-sm text-slate-400">{dateLabel(active.dateObj)}</div>
              </div>

              <div className="p-5 md:p-7">
                <div className="flex flex-wrap items-center gap-2 mb-6">
                  <span className={`rounded px-2 py-1 text-[10px] uppercase tracking-wider ${TYPE_STYLES[active.type] || TYPE_STYLES.OTHER}`}>
                    {active.type}
                  </span>
                  {active.needsAction ? <span className="rounded bg-rose-950 text-rose-200 px-2 py-1 text-[10px] uppercase tracking-wider">Needs action</span> : null}
                  {active.deadline ? <span className="text-xs text-amber-300">Deadline {String(active.deadline).slice(0, 10)}</span> : null}
                </div>

                {(() => {
                  const meta=active.meta||{};
                  const events=Array.isArray(meta.market_events)&&meta.market_events.length
                    ?meta.market_events
                    :(meta.market_event?[meta.market_event]:[]);
                  if(events.length){
                    return <div className="max-w-4xl space-y-2 text-[15px] leading-7 text-slate-200">
                      {events.map((event,index)=>{
                        const verb=event?.kind==="renewal"
                          ?"renews with"
                          :(event?.kind==="transfer"?"transfers to":"signs with");
                        return <div key={(event?.negotiation_id||event?.driver_id||"event")+"_"+index} className="rounded-lg border border-white/10 bg-[#171a23] px-3 py-2">
                          <Link to={"/drivers/"+event.driver_id} className="font-semibold text-sky-300 hover:text-sky-200 hover:underline">
                            {event.driver_name||event.driver_id}
                          </Link>
                          <span className="text-slate-400"> {" "+verb+" "} </span>
                          <Link to={"/teams/"+event.team_id} className="font-semibold text-sky-300 hover:text-sky-200 hover:underline">
                            {event.team_name||event.team_id}
                          </Link>
                          {event.role?<span className="text-slate-400"> {" as "+event.role}</span>:null}
                        </div>;
                      })}
                    </div>;
                  }
                  return <div className="max-w-4xl whitespace-pre-wrap text-[15px] leading-7 text-slate-200">
                    {active.body || "No additional details were included in this message."}
                  </div>;
                })()}

                <div className="mt-8 pt-5 border-t border-white/10 flex flex-wrap gap-2">
                  {(active.actions?.length ? active.actions : active.actionRoute ? [{ label: "Open related page", route: active.actionRoute }] : []).map((action, index) => (
                    <Link
                      key={action.route + "_" + index}
                      to={action.route}
                      className="inline-flex items-center rounded-md bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-white"
                    >
                      {action.label}
                    </Link>
                  ))}
                  {active.unread ? (
                    <Button variant="outline" onClick={() => markRead(active)}>Mark as read</Button>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <div className="h-full min-h-[420px] flex items-center justify-center text-slate-500">Select a message.</div>
          )}
        </section>
      </div>
    </div>
  );
}
