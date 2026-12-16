/* eslint-disable no-console */

import { isDriverContract } from "../domain/contractRoles.js";
import { contractActiveForYear, preferLiveRows } from "../domain/liveContracts.js";
import { applyFinanceTransaction } from "../domain/teamFinance.js";
import {
  constructorsPrizeMoney,
  seasonIsComplete,
  sponsorAnnualValue,
  sponsorIdOf,
  sponsorMonthlyFee,
  sponsorNameOf,
  sponsorObjectiveMet,
  sponsorPenaltyShare,
  sponsorUpfront,
  teamEngineSupplyCost,
  teamSeasonMetrics,
  teamSponsorContracts,
} from "../domain/teamEconomy.js";
import { aiEconomyDue, applyAIEconomy } from "./AIEconomyEngine.js";
import { commercialRightsApply, commercialRightsForSeason, commercialRightsLabel, constructorsFundShare } from "../domain/commercialRights.js";

// =================== helpers de datas ===================
const clampISO = (iso) => String(iso || "").slice(0, 10);
const parseISO = (iso) => {
  if (!iso) return new Date(NaN);
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y || 0, (m || 1) - 1, d || 1));
};
const isFirstOfMonth = (iso) => parseISO(iso).getUTCDate() === 1;
const endOfPrevMonth = (iso) => {
  const d = parseISO(iso);
  d.setUTCDate(1);  // 1º do mês corrente
  d.setUTCDate(0);  // último dia do mês anterior
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
};
const yyyymm = (iso) => clampISO(iso).slice(0, 7);

// =================== helpers genéricos ===================
const N = (v, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
};
const pick = (obj, keys, fb = undefined) => {
  for (const k of keys) {
    const v = obj ? obj[k] : undefined;
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return fb;
};
const getTeamId = (t) =>
  String(pick(t, ["team_id", "id", "name", "team_name", "short_name"], ""));

function filterByYear(records, year) {
  const y = Number(year);
  return (records || []).filter((r) => {
    const direct = pick(r, ["year", "season_year", "season", "yr", "y"], null);
    if (direct != null && direct !== "") return Number(direct) === y;

    const start = Number(pick(r, ["start_year", "from_year", "first_year", "year_start", "from", "start"], NaN));
    const endRaw = pick(r, ["end_year", "to_year", "last_year", "year_end", "to", "end"], "");
    const end = endRaw === "" || endRaw == null ? Infinity : Number(endRaw);
    if (!Number.isNaN(start) || end !== Infinity) {
      return y >= (Number.isNaN(start) ? -Infinity : start) && y <= end;
    }

    const dateLike = pick(r, ["date", "race_date", "start_date", "end_date"], "");
    if (typeof dateLike === "string" && dateLike.length >= 4) {
      const maybe = Number(dateLike.slice(0, 4));
      return maybe === y;
    }
    return false;
  });
}

function findBrandRowForTeam(gs, year, teamId) {
  const list = filterByYear(preferLiveRows(gs, "teamBrands", "dbTeamBrands"), year);
  return (list || []).find((r) => {
    const tid = String(pick(r, ["team_id", "team", "constructor", "id"], ""));
    if (tid && String(teamId) === tid) return true;
    const rn = pick(r, ["team_name", "short_name", "name"], "");
    const tn = pick(gs.team, ["team_name", "short_name", "name"], "");
    return rn && tn && rn.toLowerCase().replace(/[^a-z0-9]+/g, "") === tn.toLowerCase().replace(/[^a-z0-9]+/g, "");
  }) || null;
}

function findContracts(gs, year, type /* "driver"|"staff" */) {
  const source = type === "staff"
    ? preferLiveRows(gs, "staffContracts", "dbStaffContracts")
    : preferLiveRows(gs, "contracts", "dbContracts");
  const arr = source.filter((contract) => contractActiveForYear(contract, year));
  return type === "driver" ? arr.filter(isDriverContract) : arr;
}

function findTeamEngineRow(gs, year, teamId) {
  const arr = filterByYear(preferLiveRows(gs, "teamEngines", "dbTeamEngines"), year);
  return (arr || []).find((r) => {
    const tid = String(pick(r, ["team_id","team","constructor","id"], ""));
    return tid === String(teamId);
  }) || null;
}

// Sponsor deals run from start_year to end_year (a 1980–1981 deal also pays
// in 1981), whatever single "year" the row was created with.
function findSponsorContracts(gs, year, teamId) {
  return teamSponsorContracts(gs, teamId, year);
}

function sponsorStartYear(sp, year) {
  return Number(pick(sp, ["start_year", "year", "season_year"], year)) || year;
}
function upfrontSig(teamId, sp, year) {
  return `sp_upfront:${sponsorStartYear(sp, year)}:${teamId}:${String(pick(sp, ["sponsor_id", "id", "name"], "X"))}`;
}
// The Finances page books the upfront itself when the player signs a deal.
function upfrontAlreadyBooked(gs, teamId, sp, year) {
  const pageSig = `sponsor-upfront:${teamId}:${sponsorStartYear(sp, year)}:${sponsorIdOf(sp)}`;
  return (gs.financeLog || []).some((row) => row?.sig === pageSig);
}

// =================== ledger + flags ===================
function recordFinanceTransaction(gs, tx) {
  return applyFinanceTransaction(gs, {
    ...tx,
    teamId: getTeamId(gs.team || {}),
  });
}

function flagWasSet(gs, key) {
  const f = gs.financeFlags || {};
  return !!f[key];
}
function setFlag(gs, key) {
  const f = { ...(gs.financeFlags || {}) };
  f[key] = true;
  return { ...(gs || {}), financeFlags: f };
}

// =================== email resumo mensal ===================
function formatMoney(n) {
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(
      Number(n || 0)
    );
  } catch {
    return `${n}`;
  }
}
function makeMonthlyInbox(todayISO, txs) {
  if (!txs.length) return null;
  const month = yyyymm(endOfPrevMonth(todayISO));
  const inc = txs.filter((t) => t.amount > 0).reduce((s, t) => s + (t.amount || 0), 0);
  const exp = txs.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount || 0), 0);
  const net = inc - exp;

  const lines = txs
    .slice()
    .reverse() // ordem cronológica
    .map((t) => `• ${t.type === "income" ? "+" : "-"} ${t.category} — ${t.desc}: ${formatMoney(t.amount)}`)
    .join("\n");

  return {
    id: `mail_fin_${month}`,
    date: todayISO,
    from: "Finance Dept.",
    tag: "Finance",
    subject: `Monthly Cashflow — ${month}`,
    body: `Summary for ${month}:\n\nIncome: ${formatMoney(inc)}\nExpense: ${formatMoney(-exp)}\nNet: ${formatMoney(net)}\n\nDetails:\n${lines}`,
  };
}

// =================== processadores ===================

// 1) Upfront de sponsors (uma vez quando chega a data)
function processSponsorsUpfront(gs) {
  const y = gs.activeYear || 1980;
  const teamId = getTeamId(gs.team || {});
  if (!teamId) return gs;

  const sponsors = findSponsorContracts(gs, y, teamId);
  let next = gs;

  for (const sp of sponsors) {
    const startDate = String(pick(sp, ["start_date", "since", "date_start"], `${sponsorStartYear(sp, y)}-01-01`)).slice(0, 10);
    const sig = upfrontSig(teamId, sp, y);
    if (flagWasSet(next, sig)) continue;
    if (upfrontAlreadyBooked(next, teamId, sp, y)) { next = setFlag(next, sig); continue; }

    const upfront = sponsorUpfront(sp);
    if (upfront > 0 && clampISO(gs.currentDateISO) >= startDate) {
      next = recordFinanceTransaction(next, {
        dateISO: clampISO(gs.currentDateISO),
        type: "income",
        category: "Sponsor - Upfront",
        desc: sponsorNameOf(sp),
        amount: upfront,
        sig,
      });
      next = setFlag(next, sig);
    }
  }
  return next;
}

// 2) Fecho mensal (executa no dia 1 → fecha mês anterior)
function processMonthEnd(gs) {
  const today = clampISO(gs.currentDateISO);
  if (!isFirstOfMonth(today)) return gs;

  const y = gs.activeYear || 1980;
  const prevMonthISO = endOfPrevMonth(today); // data em que vamos lançar os movimentos
  const prevKey = yyyymm(prevMonthISO);
  const teamId = getTeamId(gs.team || {});
  if (!teamId) return gs;

  const guardKey = `monthend_${prevKey}_${teamId}`;
  if (flagWasSet(gs, guardKey)) return gs;

  let next = gs;
  const freshTx = [];

  // 2.1 Sponsors — uma linha por sponsor (mensalidade)
  const sponsors = findSponsorContracts(gs, y, teamId);
  for (const sp of sponsors) {
    const name = String(pick(sp, ["sponsor_name", "name"], "Sponsor"));
    const sponsorId = String(pick(sp, ["sponsor_id", "id", "name"], name));
    const monthly = sponsorMonthlyFee(sp);

    if (monthly && Math.abs(monthly) > 0) {
      const tx = {
        dateISO: prevMonthISO,
        type: "income",
        category: "Sponsor - Monthly",
        desc: name,
        amount: Math.round(Math.abs(monthly)),
        sig: `spM:${prevKey}:${teamId}:${sponsorId}`,
      };
      next = recordFinanceTransaction(next, tx);
      freshTx.push({ ...tx, type: "income" });
    }
  }

  // 2.1b TV and commercial rights (from 1981): the month's instalment for the
  // constructors' position of the season before.
  const rights = commercialRightsForSeason(gs, teamId, Number(prevMonthISO.slice(0, 4)) || y);
  if (rights.applies && rights.monthly > 0) {
    const tx = {
      dateISO: prevMonthISO,
      type: "income",
      category: "Commercial Rights",
      desc: `${commercialRightsLabel(rights)} — ${prevKey}`,
      amount: rights.monthly,
      sig: `tvRights:${prevKey}:${teamId}`,
    };
    next = recordFinanceTransaction(next, tx);
    freshTx.push({ ...tx, type: "income" });
  }

  // 2.2 Staff — uma linha por pessoa
  const staff = findContracts(gs, y, "staff").filter(
    (c) => String(pick(c, ["team_id", "team", "constructor", "id"], "")) === String(teamId)
  );
  for (const c of staff) {
    const yearly = N(pick(c, ["salary_year", "salary", "annual_salary", "yearly", "value_year"], 0), 0);
    const monthly = Math.round(yearly / 12);
    if (!monthly) continue;
    const name = pick(c, ["name", "staff_name", "person_name"], "Staff");
    const role = pick(c, ["role", "position", "job"], "Staff");
    const cid = String(pick(c, ["id", "staff_id", "person_id"], name));
    const tx = {
      dateISO: prevMonthISO,
      type: "expense",
      category: "Salary - Staff",
      desc: `${name} (${role})`,
      amount: -Math.abs(monthly),
      sig: `salS:${prevKey}:${teamId}:${cid}`,
    };
    next = recordFinanceTransaction(next, tx);
    freshTx.push({ ...tx, type: "expense" });
  }

  // 2.3 Pilotos — uma linha por piloto
  const drivers = findContracts(gs, y, "driver").filter(
    (c) => String(pick(c, ["team_id", "team", "constructor", "id"], "")) === String(teamId)
  );
  for (const c of drivers) {
    const yearly = N(pick(c, ["salary_year", "salary", "annual_salary", "yearly", "value_year"], 0), 0);
    const monthly = Math.round(yearly / 12);
    if (!monthly) continue;
    const name = pick(c, ["driver_name", "name"], "Driver");
    const did = String(pick(c, ["driver_id", "person_id", "id"], name));
    const tx = {
      dateISO: prevMonthISO,
      type: "expense",
      category: "Salary - Driver",
      desc: name,
      amount: -Math.abs(monthly),
      sig: `salD:${prevKey}:${teamId}:${did}`,
    };
    next = recordFinanceTransaction(next, tx);
    freshTx.push({ ...tx, type: "expense" });
  }

  // 2.4 Manutenção de facilities
  const brand = findBrandRowForTeam(gs, y, teamId);
  const maintYear = N(pick(brand, ["maintenance_cost", "maintenance", "facilities_maintenance"], 0), 0);
  const maintMonthly = Math.round(maintYear / 12);
  if (maintMonthly) {
    const tx = {
      dateISO: prevMonthISO,
      type: "expense",
      category: "Facilities - Maintenance",
      desc: prevKey,
      amount: -Math.abs(maintMonthly),
      sig: `maint:${prevKey}:${teamId}`,
    };
    next = recordFinanceTransaction(next, tx);
    freshTx.push({ ...tx, type: "expense" });
  }

  // 2.5 Engine supply: the annual lease (or works engine programme) in team_engines
  const engineMonthly = Math.round(teamEngineSupplyCost(gs, teamId, y) / 12);
  if (engineMonthly) {
    const tx = {
      dateISO: prevMonthISO,
      type: "expense",
      category: "Engine Supply",
      desc: prevKey,
      amount: -Math.abs(engineMonthly),
      sig: `engine:${prevKey}:${teamId}`,
    };
    next = recordFinanceTransaction(next, tx);
    freshTx.push({ ...tx, type: "expense" });
  }

  // 2.6 RD Projects (se existirem) — opcionalmente por projeto
  const rdList = Array.isArray(gs.rdProjectsActive) ? gs.rdProjectsActive : [];
  for (const [projectIndex, p] of rdList.entries()) {
    const monthly = N(p.costMonthly ?? p.monthly_cost ?? p.cost ?? 0, 0);
    if (!monthly) continue;
    const pid = String(p.id ?? p.key ?? p.name ?? `rd_${projectIndex}`);
    const tx = {
      dateISO: prevMonthISO,
      type: "expense",
      category: "R&D",
      desc: String(p.name ?? p.area ?? "Project"),
      amount: -Math.abs(monthly),
      sig: `rd:${prevKey}:${teamId}:${pid}`,
    };
    next = recordFinanceTransaction(next, tx);
    freshTx.push({ ...tx, type: "expense" });
  }

  // Email resumo
  const mail = makeMonthlyInbox(today, freshTx);
  if (mail) next = { ...next, inbox: [mail, ...(next.inbox || [])] };

  next = setFlag(next, guardKey);
  return next;
}

// 3) Operacional (carro novo / peças) caso uses filas pendentes
function processOperationalQueues(gs) {
  let next = gs;
  const q = Array.isArray(gs.financePending) ? gs.financePending.slice() : [];
  const remaining = [];

  for (const it of q) {
    if (it.done) { remaining.push(it); continue; }

    if (it.type === "new_car") {
      const y = gs.activeYear || 1980;
      const teamId = getTeamId(gs.team || {});
      const engineRow = findTeamEngineRow(gs, y, teamId);
      const cost = N(pick(engineRow, ["supply_cost", "chassis_cost", "car_supply_cost"], 0), 0);
      if (cost > 0) {
        next = recordFinanceTransaction(next, {
          dateISO: clampISO(gs.currentDateISO),
          type: "expense",
          category: "New Car",
          desc: `Season ${y}`,
          amount: -Math.abs(cost),
          sig: `newcar:${y}:${teamId}`,
        });
      }
      remaining.push({ ...it, done: true });
      continue;
    }

    if (it.type === "part") {
      const y = gs.activeYear || 1980;
      const teamId = getTeamId(gs.team || {});
      const engineRow = findTeamEngineRow(gs, y, teamId);
      const base = N(pick(engineRow, ["supply_cost"], 0), 0);
      const diff = N(it.costDifferential ?? it.diff ?? 0, 0);
      const amount = N(it.amount, (base * diff) || 0);
      if (amount > 0) {
        next = recordFinanceTransaction(next, {
          dateISO: clampISO(gs.currentDateISO),
          type: "expense",
          category: `Part - ${String(it.partKey || "component").toUpperCase()}`,
          desc: "Replacement/Manufacture",
          amount: -Math.abs(amount),
          sig: `part:${yyyymm(gs.currentDateISO)}:${teamId}:${String(it.partKey || "x")}`,
        });
      }
      remaining.push({ ...it, done: true });
      continue;
    }

    remaining.push(it);
  }

  if (remaining.length !== q.length) {
    next = { ...next, financePending: remaining };
  }
  return next;
}

// 4) Fim da época: prémio de construtores, bónus de campeão e patrocinadores
function seasonOver(gs) {
  const y = gs.activeYear || 1980;
  if (seasonIsComplete(gs, y)) return true;
  const lastIdx = Math.max(0, (gs.calendar?.length || 1) - 1);
  return Boolean(
    (gs.currentRound || 0) >= lastIdx &&
    gs.standings &&
    Array.isArray(gs.standings.drivers) &&
    gs.standings.drivers.length
  );
}

function processSeasonBonuses(gs) {
  if (!seasonOver(gs)) return gs;
  const y = gs.activeYear || 1980;
  const key = `season_bonus_${y}`;
  if (flagWasSet(gs, key)) return gs;

  const teamId = getTeamId(gs.team || {});
  const today = clampISO(gs.currentDateISO);
  const metrics = teamSeasonMetrics(gs, teamId, y);
  let next = gs;
  const lines = [];
  const book = (tx) => {
    if (!tx.amount) return;
    next = recordFinanceTransaction(next, { dateISO: today, ...tx });
    lines.push(`• ${tx.amount > 0 ? "+" : "-"} ${tx.category} — ${tx.desc}: ${formatMoney(tx.amount)}`);
  };

  // Drivers' champion bonus, only when the champion drives for this team.
  const champDriver = gs.standings?.drivers?.[0];
  const rec = findContracts(gs, y, "driver").find((c) =>
    String(pick(c, ["team_id", "team", "constructor"], "")) === String(teamId) &&
    String(pick(c, ["driver_id", "person_id", "id"], "")) === String(champDriver?.driver_id)
  );
  const bonus = N(pick(rec, ["bonus_championship", "championship_bonus"], 0), 0);
  if (rec && bonus > 0) {
    book({
      type: "expense",
      category: "Driver Bonus - Championship",
      desc: String(pick(rec, ["driver_name", "name"], champDriver?.name || "Champion")),
      amount: -Math.abs(bonus),
      sig: `bonusChamp:${y}:${String(champDriver?.driver_id || "x")}`,
    });
  }

  // Constructors' prize fund: the biggest single payment of the season. When
  // the next season pays commercial rights (from 1981), the same money for
  // this position is paid through that season instead (commercialRights.js),
  // so 1980 is the first position paid as commercial rights.
  if (metrics.constructorPosition && !commercialRightsApply(y + 1)) {
    book({
      type: "income",
      category: "Prize Money - Constructors",
      desc: `Constructors' P${metrics.constructorPosition} of ${metrics.fieldSize}`,
      amount: constructorsPrizeMoney(gs, y, metrics.constructorPosition, metrics.fieldSize),
      sig: `prizeFund:${teamId}:${y}`,
    });
  }

  // Sponsors: title bonus, or the penalty in the contract when the objective is missed.
  for (const sp of findSponsorContracts(gs, y, teamId)) {
    const name = sponsorNameOf(sp);
    const sid = sponsorIdOf(sp);
    if (metrics.constructorPosition === 1) {
      book({
        type: "income",
        category: "Sponsor - Championship Bonus",
        desc: name,
        amount: Math.abs(N(pick(sp, ["bonus_championship", "championship_bonus"], 0), 0)),
        sig: `spChamp:${teamId}:${y}:${sid}`,
      });
    }
    if (!sponsorObjectiveMet(sp, metrics)) {
      book({
        type: "expense",
        category: "Sponsor - Penalty",
        desc: `${name} — objective missed`,
        amount: -Math.round(sponsorAnnualValue(sp) * sponsorPenaltyShare(sp)),
        sig: `spPenalty:${teamId}:${y}:${sid}`,
      });
    }
  }

  // The commercial rights the position earns for next season (not booked now).
  let rightsLine = "";
  if (metrics.constructorPosition && commercialRightsApply(y + 1)) {
    const annual = constructorsFundShare(gs, y + 1, metrics.constructorPosition, metrics.fieldSize);
    rightsLine = `\n\nCommercial rights for ${y + 1} (P${metrics.constructorPosition}): ${formatMoney(annual)}, paid monthly through the season.`;
  }

  if (lines.length || rightsLine) {
    next = {
      ...next,
      inbox: [{
        id: `mail_fin_season_${y}`,
        date: today,
        from: "Finance Dept.",
        tag: "Finance",
        subject: `Season ${y} — commercial review`,
        body: `Constructors' championship: P${metrics.constructorPosition || "-"} with ${metrics.points} points.\n\n${lines.join("\n")}${rightsLine}`,
        unread: true,
      }, ...(next.inbox || [])],
    };
  }

  next = setFlag(next, key);
  return next;
}

// =================== API pública ===================
export function economyTickDue(state) {
  const gs=state||{};
  const today=clampISO(gs.currentDateISO);
  if(!today)return false;

  // Monthly payroll/sponsors/facilities are intentionally event-driven.
  if(isFirstOfMonth(today))return true;

  const y=gs.activeYear||1980;
  const teamId=getTeamId(gs.team||{});
  if(teamId){
    const sponsorDue=findSponsorContracts(gs,y,teamId).some((sp)=>{
      const startDate=String(pick(sp,["start_date","since","date_start"],`${sponsorStartYear(sp,y)}-01-01`)).slice(0,10);
      return sponsorUpfront(sp)>0&&!flagWasSet(gs,upfrontSig(teamId,sp,y))&&today>=startDate;
    });
    if(sponsorDue)return true;
  }
  if(aiEconomyDue(gs))return true;

  if((Array.isArray(gs.financePending)?gs.financePending:[]).some((item)=>item&&!item.done))return true;

  return Boolean(seasonOver(gs)&&!flagWasSet(gs,`season_bonus_${y}`));
}

export function applyEconomyTick(state) {
  let gs = { ...(state || {}) };

  if (!Array.isArray(gs.financeLog)) gs.financeLog = [];
  if (!gs.team) gs.team = { name: "Team", budget: 0 };
  if (!gs.finances) gs.finances = { budget: N(gs.team.budget, 0), balance: N(gs.team.budget, 0), weekly_burn: 0, season_spend: 0, season_income: 0 };

  // NOTA: Não lançamos "Starting Budget" no ledger (fica só no snapshot).

  // 1) sponsors upfront (quando chegar a data)
  gs = processSponsorsUpfront(gs);

  // 2) fecho mensal (dia 1 → fechar mês anterior + email)
  gs = processMonthEnd(gs);

  // 3) filas operacionais (carro/peças/RD)
  gs = processOperationalQueues(gs);

  // 4) fim da época: prémio de construtores, bónus e penalizações
  gs = processSeasonBonuses(gs);

  // 5) economia das equipas da IA (mesmas regras do jogador)
  gs = applyAIEconomy(gs);

  return gs;
}
