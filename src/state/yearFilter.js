// src/state/yearFilter.js
// Builds the game state for one historical year from the loaded database.
import { resolveDriverPortrait } from "@/domain/driverPortraits";
import { championshipPointsSystem } from "@/domain/championshipRules";
import { applyOpeningStateToDriver, openingDriverId, openingStateExcluded, openingStateIsRaceSeat, openingStateIsTeamCommitment, openingStateRowsForYear, openingTeamId } from "@/domain/driverOpeningState";
import { inferDriverWorldEntries } from "@/domain/driverWorldEntry";
import { inferDriverFeederPlacements, feederPlacementRuntimePatch } from "@/domain/driverFeederPlacement";
import { applyLowerSeriesEntriesToPlacements, openingLowerSeriesEntriesForYear } from "@/domain/lowerSeriesEntries";
import { activeLowerSeriesTeamsForYear } from "@/domain/lowerSeriesTeams";
import { materializeMissingStartingRatings } from "@/domain/driverStartingRating";
import { unexcel, pick, getTeamId, getYearNumber, extractGPYear, firstDayISO, yearFrom, ageOnYear, computeDriverStatus, activeInYear, filterByYear, filterByYearRange, qualifyingRulesForYear, normalizeTeam, sameTeam } from "./storeHelpers.js";

/**
 * The active-year view of the historical database: calendar, teams, drivers
 * (with their opening state, feeder placement and status), ratings, staff,
 * contracts, rules and the other season tables for year `year`.
 */
export function buildYearFilterState(prev, year, opts = {}) {
  const y = Number(year);
  const normalizeDate = Boolean(opts.normalizeDate);

  const calendar = (prev.dbCalendar || []).filter((gp) => extractGPYear(gp) === y);
  const driverOpeningState = openingStateRowsForYear(prev.dbDriverOpeningState || [], y);
  const hasOpeningState = driverOpeningState.length > 0;
  const openingByDriver = new Map(
    driverOpeningState.map((row) => [openingDriverId(row), row]).filter(([id]) => id)
  );

  const contractsExact = filterByYear(prev.dbContracts, y);
  const contractsRange = filterByYearRange(prev.dbContracts, y);
  const contractKey = (row) => [
    String(pick(row, ["driver_id","person_id","id"], "")),
    String(pick(row, ["team_id","team","constructor_id","constructor"], "")),
    String(pick(row, ["role","position","contract_role"], "")),
  ].join("|");
  const contractsMap = new Map();
  for (const row of [...contractsRange, ...contractsExact]) contractsMap.set(contractKey(row), row);
  const historicalContracts = [...contractsMap.values()];
  const historicalByDriverTeam = new Map(
    historicalContracts.map((row) => [[
      String(pick(row, ["driver_id","person_id","id"], "")),
      String(pick(row, ["team_id","team","constructor_id","constructor"], "")),
    ].join("|"), row])
  );

  const contracts = hasOpeningState
    ? driverOpeningState
        .filter(openingStateIsTeamCommitment)
        .map((opening) => {
          const did = openingDriverId(opening);
          const tid = openingTeamId(opening);
          if (!did || !tid) return null;
          const base = historicalByDriverTeam.get([did, tid].join("|")) || {};
          const rawRole = String(pick(opening, ["opening_role"], pick(base, ["role","position","contract_role"], "")) || "");
          const role = openingStateIsRaceSeat(opening)
            ? (/second/i.test(rawRole) ? "Second Driver" : (/main|first|lead/i.test(rawRole) ? "Main Driver" : "Race Driver"))
            : (rawRole || "Driver");
          return {
            ...base,
            year: y,
            team_id: tid,
            team_name: pick(opening, ["opening_team_name"], pick(base, ["team_name"], tid)),
            driver_id: did,
            driver_name: pick(opening, ["display_name"], pick(base, ["driver_name","name"], did)),
            role,
            status: "active",
            contract_start_year: Number(pick(base, ["contract_start_year","contract_start","start_year"], y)) || y,
            contract_until_year: Number(pick(base, ["contract_until_year","contract_until","end_year"], y)) || y,
            opening_state_seed: true,
            synthetic: false,
            source: "driver_opening_state",
            opening_world_status: pick(opening, ["opening_world_status"], null),
            opening_availability: pick(opening, ["opening_availability"], null),
          };
        })
        .filter(Boolean)
    : historicalContracts;

  const teamsAll = prev.dbTeams || [];
  let teams = teamsAll.filter((t) => contracts.some((c) => sameTeam(c, t)));
  if (teams.length === 0) {
    teams = teamsAll.filter((t) => activeInYear(t, y));
  }
  teams = teams.map(normalizeTeam);

  const driverIdsFromContracts = new Set(
    (contracts || [])
      .filter((c) => /driver/i.test(String(pick(c, ["role", "position", "contract_role"], ""))))
      .map((c) => String(unexcel(pick(c, ["driver_id", "person_id", "id"])))).filter(Boolean)
  );

  const careerRowsThisYear = filterByYear(prev.dbDriverCareer || [], y);
  const lowerSeriesRows = careerRowsThisYear.filter(
    (row) => String(pick(row, ["series_division", "division", "series"], "")).toUpperCase() !== "F1"
  );
  const lowerSeriesIds = new Set(
    lowerSeriesRows
      .map((row) => String(pick(row, ["driver_id", "person_id", "id"], "")))
      .filter(Boolean)
  );
  const lowerSeriesById = new Map();
  for (const row of lowerSeriesRows) {
    const id = String(pick(row, ["driver_id","person_id","id"], ""));
    if (id && !lowerSeriesById.has(id)) lowerSeriesById.set(id,row);
  }

  const youthRule = filterByYearRange(prev.dbYouthIntakeRules || [], y)[0] || {};
  const youthMinAge = Number(pick(youthRule, ["min_age"], 16));
  const youthMaxAge = Number(pick(youthRule, ["max_age"], 19));

  const worldEntries = inferDriverWorldEntries(prev.dbDrivers || [], {
    driverCareer: prev.dbDriverCareer || [],
    driverHistory: prev.dbDriverHistory || [],
  });
  const inferredFeederPlacements = inferDriverFeederPlacements(
    prev.dbDrivers || [],
    worldEntries,
    y,
    {
      youthMaxAge,
      series: prev.dbSeries || [],
      seriesRules: prev.dbSeriesRules || [],
      driverCareer: prev.dbDriverCareer || [],
    }
  );
  const lowerSeriesEntries=openingLowerSeriesEntriesForYear(
    prev.dbLowerSeriesEntries||[],
    y
  );
  const feederPlacements=applyLowerSeriesEntriesToPlacements(
    inferredFeederPlacements,
    lowerSeriesEntries,
    {
      year:y,
      series:prev.dbSeries||[],
      seriesRules:prev.dbSeriesRules||[],
    }
  );
  const feederPlacementByDriver = new Map(
    feederPlacements.map((row) => [String(row?.driver_id || ""), row]).filter(([id]) => id)
  );
  const feederDriverIds = new Set(
    feederPlacements
      .filter((row) => row?.active_pre_f1_world)
      .map((row) => String(row.driver_id))
  );

  const openingDriverIds = new Set(driverOpeningState.map(openingDriverId).filter(Boolean));
  const driverPool = hasOpeningState
    ? (prev.dbDrivers || []).filter((d) => {
        const id=String(d.driver_id ?? d.id ?? d.code ?? "");
        return openingDriverIds.has(id) || feederDriverIds.has(id);
      })
    : (prev.dbDrivers || []);

  const driversWithStatus = driverPool.map((d) => {
    const first = d.first_name ?? d.firstname ?? d.given_name ?? d.forename ?? d.first ?? "";
    const last = d.last_name ?? d.lastname ?? d.family_name ?? d.surname ?? d.last ?? "";
    const combo = `${first} ${last}`.trim();
    const display_name = d.driver_name || d.name || d.display_name || d.full_name || d.fullname || combo || d.code || "";
    const driverId = String(d.driver_id ?? d.id ?? d.code ?? "");
    const age = ageOnYear(d.dob ?? d.date_of_birth, y);
    const openingRow = openingByDriver.get(driverId) || null;
    const feederPatch = feederPlacementRuntimePatch(feederPlacementByDriver.get(driverId));
    const runtimeBase = {
      ...d,
      driver_id: driverId || null,
      display_name,
      name: display_name || d.name || "",
      country: d.country_name ?? d.country ?? "",
      country_code: d.country_code ?? d.nationality_code ?? "",
      dob: d.dob ?? d.date_of_birth ?? "",
      prefered_number: d.prefered_number ?? d.number ?? "",
      portrait_path: resolveDriverPortrait(driverId, y, d.portrait_path ?? d.portrait ?? ""),
      helmet_color_primary: d.helmet_color_primary ?? "",
      helmet_color_secondary: d.helmet_color_secondary ?? "",
      age,
    };
    if (hasOpeningState) {
      if (openingRow && !openingStateExcluded(openingRow)) {
        return {
          ...applyOpeningStateToDriver(runtimeBase, openingRow, y, { youthMinAge, youthMaxAge }),
          feeder_placement: "HISTORICAL_OPENING_STATE",
          world_runtime_source: "driver_opening_state",
        };
      }
      return feederPatch ? { ...runtimeBase, ...feederPatch } : null;
    }

    if (feederPatch) return { ...runtimeBase, ...feederPatch };

    const baseStatus = computeDriverStatus(y, d);
    const hasF1Contract = driverIdsFromContracts.has(driverId);
    const careerStart = d.career_start_year == null || d.career_start_year === ""
      ? NaN
      : Number(d.career_start_year);
    const f1Debut = d.f1_rookie_season == null || d.f1_rookie_season === ""
      ? NaN
      : Number(d.f1_rookie_season);
    const explicitPreF1Active =
      Number.isFinite(careerStart) &&
      careerStart <= y &&
      Number.isFinite(f1Debut) &&
      y < f1Debut;
    // Older records often omit career_start_year. In that case, infer a
    // conservative feeder-series window only shortly before the F1 debut.
    const inferredFromDebut =
      !Number.isFinite(careerStart) &&
      Number.isFinite(f1Debut) &&
      y < f1Debut &&
      (f1Debut - y) <= 3 &&
      Number.isFinite(age) &&
      age >= 16;
    const inferredPreF1Active = explicitPreF1Active || inferredFromDebut;
    const inLowerSeries = lowerSeriesIds.has(driverId) || inferredPreF1Active;
    const lowerSeriesRow = lowerSeriesById.get(driverId) || null;

    let status = baseStatus;
    if (hasF1Contract && baseStatus !== "deceased" && baseStatus !== "hidden") {
      status = "eligible";
    } else if (inLowerSeries && !hasF1Contract && !["deceased","retired","hidden"].includes(baseStatus)) {
      status = "lower_series";
    } else if (baseStatus === "pre_f1") {
      status = inferredPreF1Active ? "lower_series" : "hidden";
    }

    const isYouth =
      inLowerSeries &&
      Number.isFinite(age) &&
      age >= youthMinAge &&
      age <= youthMaxAge;
    const canHireAcademy = isYouth && !hasF1Contract;
    if (canHireAcademy) status = "junior_only";

    const canHireF1 =
      status === "eligible" ||
      ((status === "lower_series" || status === "junior_only") && Number.isFinite(age) && age >= 18);

    return {
      ...runtimeBase,
      status,
      active_lower_series: inLowerSeries,
      lower_series_name: pick(lowerSeriesRow || {}, ["series_division","division","series"], inferredPreF1Active ? "Lower Series" : ""),
      youth_eligible: isYouth,
      canHireF1,
      canHireAcademy,
    };
  });

  const drivers = driversWithStatus.filter(
    (d) =>
      d &&
      (hasOpeningState
        ? ["eligible", "lower_series", "junior_only", "retired"].includes(d.status)
        : ["eligible", "lower_series", "junior_only"].includes(d.status)) &&
      d.driver_id &&
      (d.display_name || d.name)
  );

  const driverRatingsExact = filterByYear(prev.dbDriverRatings, y);
  const staffRatingsExact  = filterByYear(prev.dbStaffRatings, y);
  const driverRatingsSeed = driverRatingsExact.length ? driverRatingsExact : filterByYearRange(prev.dbDriverRatings, y);
  const driverRatings = materializeMissingStartingRatings({
    drivers,
    existingRatings:driverRatingsSeed,
    profiles:prev.dbDriverRatingProfiles||[],
    year:y,
    placements:feederPlacements,
    historicalSnapshots:[],
    careerHistory:prev.dbDriverHistory||[],
    championshipHistory:Array.isArray(prev.dbHistoricalChampionships?.drivers)
      ?prev.dbHistoricalChampionships.drivers
      :[],
  });

  const staffRatingMap = new Map();
  const staffRatingCandidates = (prev.dbStaffRatings || [])
    .filter((row) => {
      const ry = Number(getYearNumber(row));
      return Number.isFinite(ry) && ry <= y && (y - ry) <= 5;
    })
    .sort((a,b) => Number(getYearNumber(a)) - Number(getYearNumber(b)));
  for (const row of staffRatingCandidates) {
    const id = String(pick(row, ["staff_id","person_id","id"], ""));
    if (id) staffRatingMap.set(id,row);
  }
  for (const row of staffRatingsExact) {
    const id = String(pick(row, ["staff_id","person_id","id"], ""));
    if (id) staffRatingMap.set(id,row);
  }
  const staffRatings = [...staffRatingMap.values()];
  const staffCore = (prev.dbStaffCore || []).filter((s) => {
    const born = yearFrom(pick(s, ["dob", "birthdate"], null));
    const died = yearFrom(pick(s, ["death_date"], null));
    return (!Number.isFinite(born) || born <= y) && (!Number.isFinite(died) || died >= y);
  });

  const teamBrandsExact = filterByYear(prev.dbTeamBrands, y);
  const teamBrands = teamBrandsExact.length ? teamBrandsExact : filterByYearRange(prev.dbTeamBrands, y);

  const teamEnginesExact = filterByYear(prev.dbTeamEngines, y);
  let teamEngines = teamEnginesExact.length ? teamEnginesExact : filterByYearRange(prev.dbTeamEngines, y);
  const teamSet = new Set(teams.map((t) => getTeamId(t)));
  teamEngines = teamEngines.filter((e) => {
    const tid = String(pick(e, ["team_id","team","constructor"]));
    return teams.some((t) => sameTeam(e, t)) || teamSet.has(tid);
  });

  const facilitiesExact = filterByYear(prev.dbFacilities, y);
  const facilities = facilitiesExact.length ? facilitiesExact : filterByYearRange(prev.dbFacilities, y);

  const carStatsExact = filterByYear(prev.dbCarStats || [], y);
  const carStats = carStatsExact.length ? carStatsExact : filterByYearRange(prev.dbCarStats || [], y);

  const staffContractsExact = filterByYear(prev.dbStaffContracts || [], y);
  const staffContractsRange = filterByYearRange(prev.dbStaffContracts || [], y);
  const staffContractMap = new Map();
  for (const row of [...staffContractsRange, ...staffContractsExact]) {
    const key = [
      String(pick(row, ["staff_id","person_id","id"], "")),
      String(pick(row, ["team_id","team","constructor_id","constructor"], "")),
      String(pick(row, ["role","position"], "")),
    ].join("|");
    staffContractMap.set(key,row);
  }
  const staffContracts = [...staffContractMap.values()];

  const sponsorsExact = filterByYear(prev.dbSponsorsContracts, y);
  const sponsorsContracts = sponsorsExact.length ? sponsorsExact : filterByYearRange(prev.dbSponsorsContracts, y);

  const rulesExact = filterByYear(prev.dbRules, y);
  const rulesRanged = filterByYearRange(prev.dbRules, y);
  const rules = rulesExact.length ? rulesExact : rulesRanged;

  const eraSafetyExact = filterByYear(prev.dbEraSafety, y);
  const eraSafetyRanged = filterByYearRange(prev.dbEraSafety, y);
  const eraSafety = eraSafetyExact.length ? eraSafetyExact : eraSafetyRanged;

  let accidentModel = prev.dbAccidentModel;
  if (Array.isArray(prev.dbAccidentModel)) {
    const accExact = filterByYear(prev.dbAccidentModel, y);
    const accRange = filterByYearRange(prev.dbAccidentModel, y);
    accidentModel = accExact.length ? accExact : (accRange.length ? accRange : prev.dbAccidentModel);
  }

  const tyres = filterByYear(prev.dbTyres, y).length
    ? filterByYear(prev.dbTyres, y)
    : filterByYearRange(prev.dbTyres, y);

  const pointsSystemRec = (() => {
    const exact = filterByYear(prev.dbPointsSystems, y);
    const ranged = exact.length ? exact : filterByYearRange(prev.dbPointsSystems, y);
    return championshipPointsSystem(y,ranged.length ? ranged[0] : null);
  })();

  const qualifyingRules = qualifyingRulesForYear(prev.dbQualifyingRules,prev.dbQualifyingRuleOverrides,y);

  const penaltiesRules = filterByYear(prev.dbPenaltiesRules, y).length
    ? filterByYear(prev.dbPenaltiesRules, y)
    : filterByYearRange(prev.dbPenaltiesRules, y);

  const financialRules = filterByYear(prev.dbFinancialRules, y).length
    ? filterByYear(prev.dbFinancialRules, y)
    : filterByYearRange(prev.dbFinancialRules, y);

  const agendaBlocks = filterByYear(prev.dbAgendaBlocks, y).length
    ? filterByYear(prev.dbAgendaBlocks, y)
    : filterByYearRange(prev.dbAgendaBlocks, y);

  const nextState = {
    ...prev,
    activeYear: y,
    calendar,
    teams,
    drivers,
    driverRatings,
    driverWorldEntry: worldEntries,
    driverFeederPlacement: feederPlacements,
    driverOpeningState,
    lowerSeriesTeams: activeLowerSeriesTeamsForYear(prev.dbLowerSeriesTeams || [], y),
    lowerSeriesEntries,
    staffRatings,
    staffCore,
    teamBrands,
    teamEngines,
    contracts,
    facilities,
    carStats,
    staffContracts,
    sponsorsContracts,
    rules,
    eraSafety,
    accidentModel,

    tyres,
    pointsSystem: pointsSystemRec,
    qualifyingRules,
    penaltiesRules,
    financialRules,
    agendaBlocks,
  };

  if (normalizeDate) {
    nextState.currentDateISO = firstDayISO(y);
    nextState.currentRound = 0;
  } else if (!nextState.currentDateISO || String(nextState.currentDateISO).length < 10) {
    nextState.currentDateISO = firstDayISO(y);
    nextState.currentRound = 0;
  }

  return nextState;
}
