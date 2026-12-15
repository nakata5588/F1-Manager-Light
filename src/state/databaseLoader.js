// src/state/databaseLoader.js
// Loads the historical database tables used by the game store.
import { canonicalManagerialTeamRows, mergeCanonicalTeamRows } from "@/domain/teamIdentity";
import { unexcelDeep } from "./storeHelpers.js";

/** ===== fetch JSON (public/data) ===== */
async function fetchJsonSafe(path) {
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${path}`);
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("application/json")) {
    const head = (await res.text()).slice(0, 120);
    throw new Error(`Not JSON (${ct}) on ${path}. Head: ${head}`);
  }
  return res.json();
}
async function fetchOptional(path, fallback = []) {
  try { return await fetchJsonSafe(path); }
  catch (error) {
    console.warn(`[Data] optional JSON unavailable: ${path}`, error);
    return fallback;
  }
}

/**
 * Fetches every table of the historical database (public/data), unwraps the
 * Excel values and returns them as the db* part of the game state, with the
 * years that can be played.
 */
export async function loadDatabaseTables() {
  const [
    driversRaw, calendarRaw, teamsRaw, driverRatingsRaw, driverRatingProfilesRaw, driverCareerRaw, driverHistoryRaw, historicalChampionshipsRaw, driverOpeningStateRaw, achievementsRaw,
    staffRatingsRaw, staffCoreRaw, teamBrandsRaw, teamEnginesRaw, contractsRaw, sponsorsContractsRaw,
    rulesRaw, eraSafetyRaw, accidentModelRaw, facilitiesRaw, carStatsRaw, carPartsRaw, staffContractsRaw,
    tyresRaw, pointsSystemsRaw, qualifyingRulesRaw, qualifyingRuleOverridesRaw, penaltiesRulesRaw, financialRulesRaw, boardGoalsRaw,
    agendaBlocksRaw, logosIndexRaw, aiDifficultyRaw, contractRulesRaw, youthIntakeRaw,
    scoutingZonesRaw, trackLayoutByYearRaw, teamSeasonsRaw, teamConstructorBridgeRaw, teamLineageHistoryRaw, coreTracksRaw,
    weatherProfilesRaw, weatherStatesRaw, pitcrewRosterRaw, seriesRaw, seriesRulesRaw, lowerSeriesTeamsRaw, lowerSeriesEntriesRaw, seasonIndexRaw,
  ] = await Promise.all([
    fetchJsonSafe("/data/drivers.json"),
    fetchJsonSafe("/data/calendar.json"),
    fetchJsonSafe("/data/teams.json"),
    fetchJsonSafe("/data/driver_ratings.json"),
    fetchOptional("/data/driver_rating_profiles.json", []),
    fetchJsonSafe("/data/driver_career.json"),
    fetchJsonSafe("/data/driver_f1_history.json"),
    fetchOptional("/data/historical_championships.json", { drivers: [], constructors: [] }),
    fetchOptional("/data/driver_opening_state.json", []),
    fetchJsonSafe("/data/achievements.json"),
    fetchJsonSafe("/data/staff_ratings.json"),
    fetchOptional("/data/staff_core.json", []),
    fetchJsonSafe("/data/team_brands.json"),
    fetchJsonSafe("/data/team_engines.json"),
    fetchJsonSafe("/data/contracts.json"),
    fetchJsonSafe("/data/sponsors_contracts.json"),
    fetchJsonSafe("/data/rules.json"),
    fetchJsonSafe("/data/era_safety.json"),
    fetchOptional("/data/accident_model.json", {}),
    fetchJsonSafe("/data/facilities.json"),
    fetchOptional("/data/car_stats_by_year.json", []),
    fetchOptional("/data/car_parts.json", []),
    fetchJsonSafe("/data/staff_contracts.json"),

    fetchOptional("/data/tyres_catalog.json", []),
    fetchOptional("/data/points_systems.json", []),
    fetchOptional("/data/qualifying_rules.json", []),
    fetchOptional("/data/qualifying_rule_overrides.json", []),
    fetchOptional("/data/penalties_rules.json", []),
    fetchOptional("/data/financial_rules.json", []),
    fetchOptional("/data/board_goals_templates.json", []),
    fetchOptional("/data/agenda_blocks.json", []),
    fetchOptional("/data/logos_index.json", []),
    fetchOptional("/data/ai_difficulty.json", []),
    fetchOptional("/data/contract_rules.json", []),
    fetchOptional("/data/youth_intake_rules.json", []),
    fetchOptional("/data/scouting_zones.json", []),
    fetchOptional("/data/track_layout_by_year.json", []),
    fetchJsonSafe("/data/team_seasons.json"),
    fetchOptional("/data/team_constructor_bridge.json", []),
    fetchOptional("/data/team_lineage_history.json", []),
    fetchOptional("/data/core_tracks.json", []),
    fetchOptional("/data/weather_profiles.json", []),
    fetchOptional("/data/weather_states.json", []),
    fetchOptional("/data/pitcrew_roster.json", []),
    fetchOptional("/data/series.json", []),
    fetchOptional("/data/series_rules.json", []),
    fetchOptional("/data/lower_series_teams.json", []),
    fetchOptional("/data/lower_series_entries.json", []),
    fetchJsonSafe("/data/seasons/index.json"),
  ]);

  const drivers           = unexcelDeep(driversRaw);
  const calendar          = unexcelDeep(calendarRaw);
  const teams             = mergeCanonicalTeamRows(unexcelDeep(teamsRaw));
  const driverRatings     = unexcelDeep(driverRatingsRaw);
  const driverRatingProfiles = unexcelDeep(driverRatingProfilesRaw);
  const driverCareer      = canonicalManagerialTeamRows(Array.isArray(driverCareerRaw) ? unexcelDeep(driverCareerRaw) : []);
  const driverHistory     = canonicalManagerialTeamRows(Array.isArray(driverHistoryRaw) ? unexcelDeep(driverHistoryRaw) : []);
  const historicalChampionships = historicalChampionshipsRaw && typeof historicalChampionshipsRaw === "object"
    ? unexcelDeep(historicalChampionshipsRaw)
    : { drivers: [], constructors: [] };
  const driverOpeningState = canonicalManagerialTeamRows(Array.isArray(driverOpeningStateRaw) ? unexcelDeep(driverOpeningStateRaw) : []);
  const achievements      = (achievementsRaw && typeof achievementsRaw === "object") ? unexcelDeep(achievementsRaw) : { version: 1, list: [] };
  const staffRatings      = unexcelDeep(staffRatingsRaw);
  const staffCore         = unexcelDeep(staffCoreRaw);
  const teamBrands        = canonicalManagerialTeamRows(unexcelDeep(teamBrandsRaw));
  const teamEngines       = canonicalManagerialTeamRows(unexcelDeep(teamEnginesRaw));
  const contracts         = canonicalManagerialTeamRows(unexcelDeep(contractsRaw));
  const sponsorsContracts = canonicalManagerialTeamRows(unexcelDeep(sponsorsContractsRaw));
  const rules             = unexcelDeep(rulesRaw);
  const eraSafety         = unexcelDeep(eraSafetyRaw);
  const accidentModel     = (Array.isArray(accidentModelRaw) || typeof accidentModelRaw === "object") ? unexcelDeep(accidentModelRaw) : {};
  const facilities        = canonicalManagerialTeamRows(unexcelDeep(facilitiesRaw));
  const carStats          = canonicalManagerialTeamRows(unexcelDeep(carStatsRaw));
  const carParts          = unexcelDeep(carPartsRaw);
  const staffContracts    = canonicalManagerialTeamRows(unexcelDeep(staffContractsRaw));

  const tyres              = unexcelDeep(tyresRaw);
  const pointsSystems      = unexcelDeep(pointsSystemsRaw);
  const qualifyingRulesRawDb = unexcelDeep(qualifyingRulesRaw);
  const qualifyingRuleOverrides = unexcelDeep(qualifyingRuleOverridesRaw);
  const penaltiesRules     = unexcelDeep(penaltiesRulesRaw);
  const financialRules     = unexcelDeep(financialRulesRaw);
  const boardGoals         = unexcelDeep(boardGoalsRaw);
  const agendaBlocks       = unexcelDeep(agendaBlocksRaw);
  const logosIndex         = unexcelDeep(logosIndexRaw);
  const aiDifficulty       = unexcelDeep(aiDifficultyRaw);
  const contractRules      = unexcelDeep(contractRulesRaw);
  const youthIntake        = unexcelDeep(youthIntakeRaw);
  const scoutingZones      = unexcelDeep(scoutingZonesRaw);
  const trackLayoutByYear  = unexcelDeep(trackLayoutByYearRaw);
  const teamSeasons         = canonicalManagerialTeamRows(unexcelDeep(teamSeasonsRaw));
  const teamConstructorBridge = canonicalManagerialTeamRows(unexcelDeep(teamConstructorBridgeRaw));
  const teamLineageHistory = unexcelDeep(teamLineageHistoryRaw);
  const coreTracks          = unexcelDeep(coreTracksRaw);
  const weatherProfiles     = unexcelDeep(weatherProfilesRaw);
  const weatherStates       = unexcelDeep(weatherStatesRaw);
  const pitcrewRoster       = unexcelDeep(pitcrewRosterRaw);
  const series               = unexcelDeep(seriesRaw);
  const seriesRules          = unexcelDeep(seriesRulesRaw);
  const lowerSeriesTeams     = unexcelDeep(lowerSeriesTeamsRaw);
  const lowerSeriesEntries   = unexcelDeep(lowerSeriesEntriesRaw);
  const seasonPackIndex      = Array.isArray(seasonIndexRaw?.years) ? unexcelDeep(seasonIndexRaw.years) : [];

  const packYears = seasonPackIndex
    .filter((row) => row?.ready !== false)
    .map((row) => Number(row?.year))
    .filter(Number.isInteger);
  const calendarYears=(calendar || []).map((gp) => {
    const yr = gp?.season_year ?? gp?.year ?? (typeof gp?.race_date === "string" ? gp.race_date.slice(0, 4) : null);
    return yr != null ? Number(yr) : null;
  }).filter(Number.isInteger);
  // Season Packs are a cache/materialization layer, not the authority for
  // which historical years exist. Keep New Game resilient when the local
  // ignored Season Pack index is missing, stale, or only partially built.
  const yearsAvailable=Array.from(new Set([...calendarYears,...packYears])).sort((a,b)=>a-b);

  return {
    dbDrivers: drivers,
    dbCalendar: calendar,
    dbTeams: teams,
    dbDriverRatings: driverRatings,
    dbDriverRatingProfiles: driverRatingProfiles,
    dbDriverHistory: driverHistory,
    dbHistoricalChampionships: historicalChampionships,
    dbDriverOpeningState: driverOpeningState,
    dbStaffRatings: staffRatings,
    dbStaffCore: staffCore,
    dbDriverCareer: driverCareer,
    dbAchievements: achievements,
    dbTeamBrands: teamBrands,
    dbTeamEngines: teamEngines,
    dbContracts: contracts,
    dbSponsorsContracts: sponsorsContracts,
    dbRules: rules,
    dbEraSafety: eraSafety,
    dbAccidentModel: accidentModel,
    dbFacilities: facilities,
    dbCarStats: carStats,
    dbCarParts: carParts,
    dbStaffContracts: staffContracts,

    dbTyres: tyres,
    dbPointsSystems: pointsSystems,
    dbQualifyingRules: qualifyingRulesRawDb,
    dbQualifyingRuleOverrides: qualifyingRuleOverrides,
    dbPenaltiesRules: penaltiesRules,
    dbFinancialRules: financialRules,
    dbBoardGoals: boardGoals,
    dbAgendaBlocks: agendaBlocks,
    dbLogosIndex: logosIndex,
    dbAIDifficulty: aiDifficulty,
    dbContractRules: contractRules,
    dbYouthIntakeRules: youthIntake,
    dbScoutingZones: scoutingZones,
    dbTrackLayoutByYear: trackLayoutByYear,
    dbTeamSeasons: teamSeasons,
    dbTeamConstructorBridge: teamConstructorBridge,
    dbTeamLineageHistory: teamLineageHistory,
    dbCoreTracks: coreTracks,
    dbWeatherProfiles: weatherProfiles,
    dbWeatherStates: weatherStates,
    dbPitcrewRoster: pitcrewRoster,
    dbSeries: series,
    dbSeriesRules: seriesRules,
    dbLowerSeriesTeams: lowerSeriesTeams,
    dbLowerSeriesEntries: lowerSeriesEntries,
    coreTracks,
    trackLayoutByYear,

    yearsAvailable,
    seasonPackIndex,
  };
}
