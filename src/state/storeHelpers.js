// src/state/storeHelpers.js
// Small pure helpers shared by the game store modules: Excel value
// unwrapping, record field lookup, year filters and ISO date arithmetic.

/** ===== Excel sanitizers ===== */
export function unexcel(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    // ExcelJS can export formula failures as { error: "#N/A" }. Those objects
    // must never reach React as renderable values.
    if ("error" in v && !("result" in v) && !("value" in v)) return null;
    if (v.result != null && v.result !== "") return unexcel(v.result);
    if (v.value  != null && v.value  !== "") return unexcel(v.value);
    if ("error" in v) return null;
  }
  return v;
}
export function unexcelDeep(x) {
  const u = unexcel(x);
  if (Array.isArray(u)) return u.map(unexcelDeep);
  if (u && typeof u === "object") {
    const out = {};
    for (const [k, v] of Object.entries(u)) out[k] = unexcelDeep(v);
    return out;
  }
  return u;
}

/* ======================= Helpers de mapeamento ======================= */
export function pick(obj, keys, fallback = undefined) {
  for (const k of keys) {
    const raw = obj ? obj[k] : undefined;
    const val = unexcel(raw);
    if (val !== undefined && val !== null && val !== "") return val;
  }
  return fallback;
}
export function canon(val) {
  return String(unexcel(val) ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "").trim();
}
export function getTeamId(t) {
  return String(pick(t, ["team_id", "id", "name", "team_name", "short_name"], JSON.stringify(t)));
}
export function getYearNumber(r) {
  const direct = pick(r, ["year", "season_year", "season", "yr", "y"], null);
  if (direct != null && direct !== "") return Number(direct);
  const dateLike = pick(r, ["date", "race_date", "start_date", "end_date"], "");
  if (typeof dateLike === "string" && dateLike.length >= 4) {
    const maybe = Number(dateLike.slice(0, 4));
    if (!Number.isNaN(maybe)) return maybe;
  }
  return NaN;
}
export function extractGPYear(gp) {
  const y = getYearNumber(gp);
  return Number.isNaN(y) ? NaN : y;
}

/** ===== datas util ===== */
export function firstDayISO(Y) {
  const y = String(Number(Y)).padStart(4, "0");
  return `${y}-01-01`;
}
export const clampISO = (iso) => String(iso || "").slice(0, 10);
export const parseISO = (iso) => {
  if (!iso) return new Date(NaN);
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y || 0, (m || 1) - 1, d || 1));
};
export const addDaysISO = (iso, n = 1) => {
  const d = parseISO(iso);
  if (isNaN(+d)) return iso;
  d.setUTCDate(d.getUTCDate() + n);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
};
export const firstDefined = (...vals) => vals.find((v) => v != null && v !== "");
export const gpDateISO = (gp) =>
  clampISO(firstDefined(gp?.dateISO, gp?.date, gp?.race_date, gp?.start_date, gp?.end_date, gp?.raceDate));

/** ===== atributos/driver logs ===== */
export function yearFrom(val) {
  if (!val && val !== 0) return NaN;
  if (val instanceof Date) return val.getUTCFullYear();
  const m = String(val).match(/(\d{4})/);
  return m ? Number(m[1]) : NaN;
}
export function ageOnYear(dob, Y) {
  const y = yearFrom(dob);
  return Number.isNaN(y) ? NaN : Y - y;
}
export function computeDriverStatus(selectedYear, driver) {
  const Y = Number(selectedYear);
  const birthYear = yearFrom(driver.dob ?? driver.date_of_birth);
  const start = Number(driver.career_start_year ?? NaN);
  const debut = Number(driver.f1_rookie_season ?? NaN);
  const retire = driver.career_end_year == null || driver.career_end_year === "" ? null : Number(driver.career_end_year);
  const deceasedYear = yearFrom(driver.death_date);

  if (Number.isFinite(birthYear) && Y < birthYear) return "hidden";
  if (!Number.isNaN(deceasedYear) && deceasedYear <= Y) return "deceased";
  if (Number.isFinite(start) && Y < start) return "hidden";
  if (retire !== null && Y > retire) return "retired";
  if (Number.isFinite(debut)) return Y < debut ? "pre_f1" : "eligible";
  return "pre_f1";
}
export function activeInYear(entity, year) {
  const first = pick(entity, ["first_year", "start_year", "founded_year"], -Infinity);
  const last = pick(entity, ["last_year", "end_year", "defunct_year"], Infinity);
  const y = Number(year);
  return y >= Number(first ?? -Infinity) && y <= Number(last ?? Infinity);
}
export function filterByYear(records, year) {
  const y = Number(year);
  return (records || []).filter((r) => Number(getYearNumber(r)) === y);
}
export function filterByYearRange(records, year) {
  const y = Number(year);
  return (records || []).filter((r) => {
    const start = Number(pick(r, ["start_year", "from_year", "first_year", "year_start", "start", "from", "year_from", "contract_start", "contract_start_year"], -Infinity));
    const endRaw = pick(r, ["end_year", "to_year", "last_year", "year_end", "end", "to", "year_to", "contract_until", "contract_until_year"], Infinity);
    const end = endRaw == null || endRaw === "" ? Infinity : Number(endRaw);
    if (Number.isNaN(start) && end === Infinity) {
      const yr = Number(getYearNumber(r));
      return yr === y;
    }
    return y >= (Number.isNaN(start) ? -Infinity : start) && y <= (Number.isNaN(end) ? Infinity : end);
  });
}
export function qualifyingRulesForYear(baseRows, overrideRows, year) {
  const y=Number(year);
  const historical=(baseRows||[])
    .filter((row)=>{
      const ry=Number(getYearNumber(row));
      return Number.isFinite(ry)&&ry<=y;
    })
    .sort((a,b)=>Number(getYearNumber(b))-Number(getYearNumber(a)))[0]||{};
  const overrides=filterByYearRange(overrideRows||[],y);
  const generic=overrides.filter((row)=>!pick(row,["gp_id","event_id","track_id","circuit_id"],null));
  const eventOverrides=overrides.filter((row)=>pick(row,["gp_id","event_id","track_id","circuit_id"],null));
  return {
    ...historical,
    ...generic.reduce((acc,row)=>({...acc,...row}),{}),
    year:y,
    rule_source:"historical_seed_calibration",
    event_overrides:eventOverrides.map((row)=>({...row})),
  };
}
export function normalizeTeam(t) {
  const base = pick(t, ["team_base", "base", "hq", "headquarters", "country", "location", "nation"], null);
  const name = pick(t, ["name", "team_name", "short_name"], null);
  const id = getTeamId(t);
  return { ...t, team_id: id, name: name ?? id, base };
}
export function sameTeam(rec, team) {
  const recId = pick(rec, ["team_id", "team", "constructor_id", "constructor", "name", "team_name", "short_name"]);
  if (recId != null && getTeamId(team) === String(recId)) return true;
  const rn = pick(rec, ["team_name", "constructor", "name", "team", "short_name"]);
  const tn = pick(team, ["name", "team_name", "short_name"]);
  return rn && tn && canon(rn) === canon(tn);
}

/* ===== Helpers Finance ===== */
export function findTeamBrandForYear(gs, teamId, year) {
  const pool = gs.dbTeamBrands || [];
  const exact = pool.filter(r => String(pick(r, ["team_id","team","constructor"])) === String(teamId) && Number(getYearNumber(r)) === Number(year));
  if (exact.length) return exact[0];
  const ranged = filterByYearRange(pool, year).find(r => String(pick(r, ["team_id","team","constructor"])) === String(teamId));
  return ranged || null;
}
export function computeStartingBudget(gs, teamId, year) {
  const rec = findTeamBrandForYear(gs, teamId, year);
  const val = Number(pick(rec || {}, ["starting_budget", "start_budget", "budget_start"], 0)) || 0;
  return Math.max(0, val);
}
