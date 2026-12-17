// src/state/GameStore.js
// The game store: career state, loading and saving, year filter, season
// rollover and the daily advance. Larger parts live next to it:
//   storeHelpers.js        pure helpers (Excel values, year filters, dates)
//   storePersistence.js    Continue snapshot, session recovery, save loading
//   databaseLoader.js      historical database tables
//   yearFilter.js          the game state for one historical year
//   dailyWorld.js          the daily world pipeline
//   raceWeekendActions.js  Race Weekend actions
import { create } from "zustand";
import { createCareerMeta } from "@/core/careerBoundary";
import { rolloverSeasonPure } from "@/core/season";
import { fetchSeasonPack, materializeSeasonPackFromDatabaseState, seasonPackStatePatch } from "@/data/seasonPackLoader";
import { withOpeningEconomy } from "@/domain/openingBudgets.js";
import { teamStartingBudget } from "@/domain/teamEconomy.js";
import { defaultDriverCondition } from "@/domain/driverRating";
import { historicalAssetCandidatesWithOverrides } from "@/domain/historicalAssets";
import { withVisualAssetOverride, withoutVisualAssetOverride } from "@/domain/visualAssetOverrides";
import { buildFreshCareerState } from "@/state/newGameRuntime";
import { createManagerProfile } from "@/domain/managerProfile";
import { applyPlayerManagerTeamPrincipalAppointment, playerManagerIsActiveTeamPrincipal } from "@/domain/managerEmployment";
import { GAME_VERSION, SAVE_SCHEMA_VERSION, createNewSaveMeta, extractGameStateFromStoredSave } from "@/core/saveSafety";
import { applySessionRecoverySnapshot, clearSessionRecoverySnapshot } from "@/domain/sessionRecovery";
import { processPlayerTechnicalLifecycle } from "@/domain/playerTechnicalLifecycle";
import { syncGarageState } from "@/domain/garage";
import { DEFAULT_USER_SETTINGS, mergeUserSettings, readUserSettings, writeUserSettings } from "@/domain/userPreferences";
import { canonicalTeamName } from "@/domain/teamIdentity";
import { seasonReviewBlocksRollover } from "@/domain/seasonReview";
import { isSaveQuotaError } from "./manualSavePersistence.js";
import { createLegacyCareerRepository } from "./careerSaveRepository.js";
import { pick, canon, getTeamId, getYearNumber, firstDayISO, clampISO, parseISO, addDaysISO, gpDateISO, filterByYear, filterByYearRange, computeStartingBudget } from "./storeHelpers.js";
import { SAVE_KEY, LAST_SAVE_KEY, SESSION_RECOVERY_KEY, nowIso, defaultSaveName, safeJSONParse, writeManualSave, makeLightSnapshot, setRollingSnapshot, writeRollingAutosave, setSessionRecoverySnapshot, sessionRecoverySnapshot, hydrateLoadedGameState, latestManualSaveKey } from "./storePersistence.js";
import { dailyPipelineFailure, autosimUnemployedRaceForDay, applyDailyWorldSystems } from "./dailyWorld.js";
import { buildYearFilterState } from "./yearFilter.js";
import { loadDatabaseTables } from "./databaseLoader.js";
import { createRaceWeekendActions } from "./raceWeekendActions.js";

export { makeLightSnapshot };

/** ===== DEFAULT SETTINGS ===== */
const defaultSettings = DEFAULT_USER_SETTINGS;

/* ======================= STORE ======================= */
export const useGame = create((set, get) => ({
  gameState: {
    currentDateISO: "1980-01-01",
    currentRound: 0,

    // DB bruta
    dbCalendar: [],
    dbDrivers: [],
    dbTeams: [],
    dbDriverRatings: [],
    dbDriverRatingProfiles: [],
    dbDriverHistory: [],
    dbHistoricalChampionships: { drivers: [], constructors: [] },
    dbDriverOpeningState: [],
    dbStaffRatings: [],
    dbTeamBrands: [],
    dbTeamEngines: [],
    dbContracts: [],
    dbSponsorsContracts: [],
    dbRules: [],
    dbEraSafety: [],
    dbAccidentModel: [],
    dbFacilities: [],
    dbCarStats: [],
    dbCarParts: [],
    dbStaffContracts: [],
    dbStaffCore: [],

    // novas DBs
    dbTyres: [],
    dbPointsSystems: [],
    dbQualifyingRules: [],
    dbQualifyingRuleOverrides: [],
    dbPenaltiesRules: [],
    dbFinancialRules: [],
    dbBoardGoals: [],
    dbAgendaBlocks: [],
    dbLogosIndex: [],
    dbAIDifficulty: [],
    dbContractRules: [],
    dbYouthIntakeRules: [],
    dbScoutingZones: [],
    dbTrackLayoutByYear: [],
    dbTeamSeasons: [],
    dbTeamConstructorBridge: [],
    dbTeamLineageHistory: [],
    dbCoreTracks: [],
    dbWeatherProfiles: [],
    dbWeatherStates: [],
    dbPitcrewRoster: [],
    dbLowerSeriesTeams: [],
    dbLowerSeriesEntries: [],

    yearsAvailable: [],
    seasonPackIndex: [],
    seasonPackMeta: null,

    // filtrados
    activeYear: 1980,
    calendar: [],
    drivers: [],
    teams: [],
    driverRatings: [],
    driverWorldEntry: [],
    driverFeederPlacement: [],
    driverOpeningState: [],
    lowerSeriesTeams: [],
    lowerSeriesEntries: [],
    staffRatings: [],
    staffCore: [],
    teamBrands: [],
    teamHistoricalStrength: [],
    teamEngines: [],
    contracts: [],
    sponsorsContracts: [],
    rules: [],
    eraSafety: [],
    accidentModel: [],
    facilities: [],
    carStats: [],
    staffContracts: [],

    // filtrados novos
    tyres: [],
    pointsSystem: null,
    qualifyingRules: null,
    penaltiesRules: [],
    financialRules: [],
    agendaBlocks: [],
    coreTracks: [],
    trackLayoutByYear: [],

    // adicionais
    driverStats: {},
    driverCareer: {},
    driverAttributes: {},
    driverMentalStateLog: {},
    driverRelationships: { version: 2, relations: {}, log: [] },
    driverRivalries: { version: 1, pairs: {}, log: [] },
    driverStaffAssignments: { version: 1, assignments: {}, history: [] },
    driverAvailability: {},
    medicalHistory: [],
    temporaryDriverAssignments: [],
    driverNegotiations: [],
    staffNegotiations: [],
    teamStakeholders: [],
    managerJobApplications: [],
    managerEmploymentState: {},
    managerControlArchive: {},
    raceEntryState: null,
    raceWeekendState: null,
    dbAchievements: [],
    achievements: [],
    dbDriverCareer: [],
    dbSeries: [],
    dbSeriesRules: [],

    // Settings
    settings: readUserSettings(),

    // save/ui
    team: null,
    manager: null,
    standings: { drivers: [], teams: [] },
    visualAssetOverrides: { drivers: {}, staff: {}, teams: {} },

    // Inbox e fila
    inbox: [],
    eventsQueue: [],

    // histórico de atributos por piloto
    driverAttrLog: {},

    // 💰 Finanças
    financeLog: [],
    finances: null,

    // 🔄 Season summary modal flag
    showSeasonSummary: false,
  },

  currentSaveKey: null,
  raceWeekendAutosimActive: false,
  raceWeekendPlaybackEpoch: 0,

  /* ==== UI Toaster ==== */
  uiToasts: [],
  pushToast: (input) => {
    const allow = get().gameState?.settings?.notifications !== false;
    if (!allow) return null;
    const id = input?.id || `t_${Date.now()}_${Math.random().toString(36).slice(2,6)}`;
    const toast = {
      id,
      title: input?.title || "Notification",
      description: input?.description || "",
      type: input?.type || "info",
      ttl: Number.isFinite(input?.ttl) ? input.ttl : 3000,
    };
    set((s) => ({ uiToasts: [...(s.uiToasts || []), toast] }));
    if (toast.ttl > 0) {
      setTimeout(() => { try { get().dismissToast(id); } catch {} }, toast.ttl);
    }
    return id;
  },
  dismissToast: (id) => set((s) => ({ uiToasts: (s.uiToasts || []).filter((t) => t.id !== id) })),

  setGameState: (partial) => set((s) => ({ gameState: { ...s.gameState, ...partial } })),

  setVisualAssetOverride: (input) => set((s) => ({
    gameState: {
      ...s.gameState,
      visualAssetOverrides: withVisualAssetOverride(s.gameState?.visualAssetOverrides, input),
    },
  })),

  clearVisualAssetOverride: (input) => set((s) => ({
    gameState: {
      ...s.gameState,
      visualAssetOverrides: withoutVisualAssetOverride(s.gameState?.visualAssetOverrides, input),
    },
  })),

  updateSettings: (next) => {
    set((state) => {
      const settings=mergeUserSettings({
        ...(state.gameState?.settings||{}),
        ...(next||{}),
        display:{...(state.gameState?.settings?.display||{}),...(next?.display||{})},
        audio:{...(state.gameState?.settings?.audio||{}),...(next?.audio||{})},
        gameplay:{...(state.gameState?.settings?.gameplay||{}),...(next?.gameplay||{})},
        data:{...(state.gameState?.settings?.data||{}),...(next?.data||{})},
        developer:{...(state.gameState?.settings?.developer||{}),...(next?.developer||{})},
      });
      writeUserSettings(settings);
      return {
        gameState: {
          ...state.gameState,
          settings,
        },
      };
    });
  },

  loadSeasonPack: async (yearInput, { fallback = true } = {}) => {
    const year = Number(yearInput);
    if (!Number.isInteger(year)) return { ok: false, source: "invalid" };
    try {
      const pack = await fetchSeasonPack(year);
      const patch = seasonPackStatePatch(pack);
      set((s) => ({
        gameState: withOpeningEconomy({
          ...s.gameState,
          ...patch,
        }, year),
      }));
      return { ok: true, source: "season-pack", pack };
    } catch (error) {
      console.warn(`[SeasonPack] ${year} generated file unavailable; materializing from loaded historical DB.`, error);
      if (fallback) {
        try {
          const pack = materializeSeasonPackFromDatabaseState(get().gameState, year);
          const patch = seasonPackStatePatch(pack);
          set((s) => ({
            gameState: withOpeningEconomy({
              ...s.gameState,
              ...patch,
              seasonPackMeta: {
                ...(patch.seasonPackMeta || {}),
                source: "runtime_materializer",
                generated_file_error: String(error?.message || error),
              },
            }, year),
          }));
          return { ok: true, source: "runtime-materializer", pack, error };
        } catch (materializeError) {
          console.error(
            `[SeasonPack] ${year} unavailable: generated file and runtime materializer both failed.`,
            materializeError
          );
          return {
            ok: false,
            source: "unavailable",
            error: materializeError,
            generatedFileError: error,
          };
        }
      }
      return { ok: false, source: "season-pack", error };
    }
  },

  setActiveYear: (year, opts = { normalizeDate: true }) => {
    const { normalizeDate = true } = opts || {};
    get().applyYearFilter(Number(year), { normalizeDate });
  },

  /** ===================== ROLLOVER / NEW SEASON ===================== */
  rolloverSeason: async (targetYear) => {
    const st = get().gameState || {};
    const nextYear = Number(targetYear ?? (st.activeYear || 1980) + 1);

    try {
      // Never applyYearFilter here: that would replace the simulated career
      // with historical future assignments/outcomes from the Global Database.
      // Build the full next state before committing it so rollover is atomic.
      const nextState=processPlayerTechnicalLifecycle(rolloverSeasonPure(st,nextYear));
      const committed={...nextState,_seasonReviewConfirmedFor:Number(st.activeYear)||null};
      set({gameState:committed});
      get().pushToast?.({
        title: `Season ${nextYear} started`,
        description: "Career world rolled forward; structural calendar loaded.",
        type: "success",
        ttl: 3000,
      });
      return {ok:true,gameState:committed};
    } catch (error) {
      console.error("[SeasonRollover] failed; current career state preserved:",error);
      get().pushToast?.({
        title: "Season rollover failed",
        description: String(error?.message||error||"The next season could not be created."),
        type: "error",
        ttl: 7000,
      });
      return {ok:false,error};
    }
  },

  /** ===================== AVANÇAR UM DIA ===================== */
  advanceOneDay: async () => {
    const s = get().gameState;
    const baseISO = clampISO(s.currentDateISO || firstDayISO(s.activeYear || 1980));
    const newISO  = addDaysISO(baseISO, 1);
    if (seasonReviewBlocksRollover(s, newISO)) {
      // The new season starts only from the season review.
      set({ gameState: { ...s, showSeasonSummary: true } });
      return;
    }
    const nextCalendarYear = Number(String(newISO).slice(0, 4));
    let updated = { ...s, currentDateISO: newISO };
    if (Number.isInteger(nextCalendarYear) && nextCalendarYear > Number(s.activeYear || 0)) {
      updated = rolloverSeasonPure(s, nextCalendarYear);
    }
    updated=await autosimUnemployedRaceForDay(updated);

    // One canonical daily subsystem pipeline for both advance paths.
    updated=await applyDailyWorldSystems(updated);

    set({ gameState: updated });

    // ---- Fim de época: se já passámos a última corrida, abre Season Summary ----
    try {
      const gs = get().gameState || updated || {};
      const lastIdx = Math.max(0, (gs.calendar?.length || 1) - 1);
      const lastRaceISO = gpDateISO(gs.calendar?.[lastIdx]);
      const todayISO = clampISO(gs.currentDateISO);
      const yearNow = gs.activeYear || gs.seasonYear || gs.season || null;

      const canTrigger =
        lastRaceISO &&
        todayISO > lastRaceISO &&
        gs._seasonFinishedAt !== yearNow;

      if (canTrigger) {
        set({ gameState: { ...gs, _seasonFinishedAt: yearNow, showSeasonSummary: true } });
      }
    } catch (e) {
      console.warn("end-of-season check failed:", e);
    }
  },

  /** ===================== CARREGAR DB ===================== */
  loadData: async () => {
    try {
      const tables = await loadDatabaseTables();
      const { yearsAvailable } = tables;
      set((s) => ({ gameState: { ...s.gameState, ...tables } }));

      const activeY = get().gameState.activeYear || (yearsAvailable[0] ?? 1980);
      const hydrated = get().gameState;
      const hasActiveCareer = Boolean(
        hydrated?.careerMeta?.started &&
        Array.isArray(hydrated?.teams) && hydrated.teams.length &&
        Array.isArray(hydrated?.drivers) && hydrated.drivers.length
      );
      // Rehydrating db* for a lightweight save must never replace the active
      // simulated world with the historical database for the same year.
      if (!hasActiveCareer) get().applyYearFilter(activeY);

      set((s) => {
        const gs = s.gameState;
        const needsInit = !gs.currentDateISO || String(gs.currentDateISO).length < 10;
        return needsInit
          ? { gameState: { ...gs, currentDateISO: firstDayISO(activeY), currentRound: 0 } }
          : { gameState: gs };
      });

      // inbox seed mínima
      set((s) => ({
        gameState: {
          ...s.gameState,
          team: s.gameState.team ?? (s.gameState?.careerMeta?.started ? null : { name: "McLaren" }),
          inbox:
            s.gameState.inbox.length > 0
              ? s.gameState.inbox
              : [
                  {
                    id: 1,
                    subject: "Tyre allocation confirmed",
                    from: "FIA",
                    tag: "FIA",
                    date: `${activeY}-01-05`,
                    body: "Tyre allocation for the next GP has been confirmed.",
                  },
                  {
                    id: 2,
                    subject: "Sponsor meeting recap",
                    from: "Commercial",
                    tag: "Sponsors",
                    date: `${activeY}-01-03`,
                    body: "Meeting with partners completed. Expect contract updates soon.",
                  },
                ],
          eventsQueue: s.gameState.eventsQueue || [],
          driverAttrLog: s.gameState.driverAttrLog || {},
        },
      }));
    } catch (err) {
      console.error("loadData() failed:", err);
    }
  },

  /** ===================== FILTRO POR ANO ===================== */
  applyYearFilter: (year, opts = {}) => {
    set(() => ({ gameState: withOpeningEconomy(buildYearFilterState(get().gameState, year, opts), Number(year)) }));
  },

  /** ===================== UTIL DE EQUIPA ===================== */
  getTeamDisplayName: (team) => {
    const st = get().gameState;
    const brands = st.teamBrands?.length ? st.teamBrands : st.dbTeamBrands || [];
    const rec =
      (brands || []).find((b) => {
        const recId = pick(b, ["team_id", "team", "constructor_id", "constructor", "name", "team_name", "short_name"]);
        if (recId != null && getTeamId(team) === String(recId)) return true;
        const rn = pick(b, ["team_name", "constructor", "name", "team", "short_name"]);
        const tn = pick(team, ["name", "team_name", "short_name"]);
        return rn && tn && canon(rn) === canon(tn);
      }) || null;

    const brandName = pick(rec, ["official_name", "team_name", "name", "short_name"], null);
    const teamFallback = pick(team, ["official_name", "team_name", "name", "short_name"], getTeamId(team));
    return canonicalTeamName(brandName ?? teamFallback);
  },

  getTeamLogoCandidates: (team, yearOverride = null, brand = null) => {
    const st = get().gameState;
    const id = getTeamId(team);
    const parsedYear = Number(yearOverride);
    const year = Number.isFinite(parsedYear) ? parsedYear : (Number(st.activeYear) || 1980);
    const aliases = [
      id,
      team?.short_name,
      team?.team_name,
      team?.name,
      brand?.short_name,
      brand?.team_name,
      brand?.name,
    ];

    // Generated manifest first: O(1) alias lookup + tiny timeline binary search.
    const generated = historicalAssetCandidatesWithOverrides("teams", aliases, year, st.visualAssetOverrides, id, []);

    // Keep the historical DB logo index and legacy filenames as fallbacks.
    const viaIndex = (st.dbLogosIndex || []).filter((r) => {
      const tid = String(pick(r, ["team_id","id"]));
      const from = Number(pick(r, ["year_from","from"], -Infinity));
      const to   = Number(pick(r, ["year_to","to"], Infinity));
      return tid === String(id) && year >= from && year <= (isNaN(to) ? Infinity : to);
    }).map((r) => String(pick(r, ["path_rel","path","logo_path"]))
      .replace(/^\/+/, "")
      .replace(/^public\//, ""))
      .filter(Boolean);

    const short = (team?.short_name || team?.team_name || team?.name || "")
      .toString()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "");
    const legacy = [...viaIndex, `logos/teams/${id}.png`];
    if (short && short !== String(id).toLowerCase()) legacy.push(`logos/teams/${short}.png`);

    const base = (import.meta?.env?.BASE_URL ?? "/").replace(/\/+$/, "");
    const legacyUrls = legacy
      .filter(Boolean)
      .map((rel) => `${base}/${String(rel).replace(/^\/+/, "")}`);

    return Array.from(new Set([...generated, ...legacyUrls].filter(Boolean)));
  },

  /** ===================== NEW GAME ===================== */
  startNewGame: (cfg) => {
    const { year, team, difficulty, manager } = cfg;
    const y = Number(year);
    if (Number(get().gameState?.seasonPackMeta?.year) !== y) {
      get().applyYearFilter(y, { normalizeDate: true });
    }

    const teamId = getTeamId(team || {});
    // Every team of the season gets its opening budget on one scale (own
    // team_brands row, its predecessor's, or an era estimate).
    const db = withOpeningEconomy(get().gameState, y);
    const startingBudget = teamStartingBudget(db, teamId, y);
    const managerProfile = manager ? createManagerProfile(manager, { year: y, team }) : null;
    const initialDriverConditions = Object.fromEntries(
      (db.drivers || []).map((d) => [String(d?.driver_id ?? d?.id ?? ""), defaultDriverCondition()]).filter(([id]) => id)
    );

    let fresh = buildFreshCareerState(db, {
      currentDateISO: firstDayISO(y),
      currentRound: 0,
      activeYear: y,
      team: team ? { ...team, budget: startingBudget } : null,
      manager: managerProfile,
      careerMeta: createCareerMeta(db, y),
      saveMeta: createNewSaveMeta({ year: y, teamId }),
      settings: db?.settings ?? defaultSettings,
      inbox: [{
        id: `welcome_${y}_${teamId || "team"}`,
        subject: "Welcome to the paddock",
        from: "FIA",
        tag: "FIA",
        date: `${y}-01-02`,
        body: managerProfile
          ? `${managerProfile.display_name}, welcome to the ${y} season. Difficulty set to ${difficulty}. Good luck!`
          : `Difficulty set to ${difficulty}. Good luck!`,
      }],
      driverAttributes: initialDriverConditions,
      finances: {
        budget: startingBudget,
        balance: startingBudget,
        weekly_burn: 0,
        season_spend: 0,
        season_income: 0,
      },
    });

    fresh = applyPlayerManagerTeamPrincipalAppointment(fresh);

    // A fresh career starts with newly-created physical cars and pristine
    // standard components. No garage/wear state may come from the old career.
    fresh = { ...fresh, garage: syncGarageState(fresh, fresh.garage) };

    set({ gameState: fresh, currentSaveKey: null });
  },

  startNewGameFromCreateTeam: (payload) => {
    try {
      const { year, team, drivers, difficulty, manager } = payload;
      const y = Number(year);
      if (Number(get().gameState?.seasonPackMeta?.year) !== y) {
        get().applyYearFilter(y, { normalizeDate: true });
      }

      const teamId = getTeamId(team || {});
      const db = withOpeningEconomy(get().gameState, y);
      const startingBudget = computeStartingBudget(db, teamId, y);
      const initialDriverConditions = Object.fromEntries(
        (db.drivers || []).map((d) => [String(d?.driver_id ?? d?.id ?? ""), defaultDriverCondition()]).filter(([id]) => id)
      );

      const userTeam = {
        team_id: team.team_id,
        name: team.name,
        short_name: team.short_name,
        colors: team.colors,
        engine_id: team.engine_id,
        budget: startingBudget,
        logo_data_url: team.logo_data_url ?? null,
        logo_file_name: team.logo_file_name ?? null,
        is_user_controlled: true,
      };

      const managerProfile = manager ? createManagerProfile(manager, { year: y, team: userTeam }) : null;

      let fresh = buildFreshCareerState(db, {
        currentDateISO: firstDayISO(y),
        currentRound: 0,
        activeYear: y,
        careerMeta: createCareerMeta(db, y),
        saveMeta: createNewSaveMeta({ year: y, teamId }),
        team: userTeam,
        manager: managerProfile,
        selectedDrivers: Array.isArray(drivers) ? drivers : [],
        settings: db?.settings ?? defaultSettings,
        inbox: [
          {
            id: `welcome_${y}_${teamId || "team"}`,
            subject: "Welcome to the paddock",
            from: "FIA",
            tag: "FIA",
            date: `${y}-01-02`,
            body: `Your entry has been accepted for the ${y} World Championship.`,
          },
          {
            id: `supplier_${y}_${teamId || "team"}`,
            subject: "Supplier contract signed",
            from: "Commercial",
            tag: "Suppliers",
            date: `${y}-01-03`,
            body: `Engine supply confirmed for ${team.short_name}.`,
          },
        ],
        driverAttributes: initialDriverConditions,
        finances: {
          budget: startingBudget,
          balance: startingBudget,
          weekly_burn: 0,
          season_spend: 0,
          season_income: 0,
        },
      });

      fresh = applyPlayerManagerTeamPrincipalAppointment(fresh);

      // Create Team may not yet have canonical driver contracts, so keep the
      // garage fresh and let the normal roster sync assign seats once available.
      fresh = { ...fresh, garage: syncGarageState(fresh, fresh.garage) };

      set({ gameState: fresh, currentSaveKey: null });
      get().saveLocal?.();
      return true;
    } catch (e) {
      console.error("startNewGameFromCreateTeam() failed:", e);
      return false;
    }
  },

  /** ===================== SAVE / LOAD ===================== */
  saveLocal: () => {
    try {
      const state = get().gameState;
      const sessionOk = setSessionRecoverySnapshot(state);
      const light = makeLightSnapshot(state);
      // SAVE_KEY is the rolling "Continue" snapshot. It must not create a
      // visible/manual save slot every time a new career starts or autosaves.
      const rollingOk = setRollingSnapshot(JSON.stringify(light));
      return rollingOk || sessionOk;
    } catch (e) {
      console.error("saveLocal() failed:", e);
      return false;
    }
  },

  loadLocal: () => {
    try {
      const raw = createLegacyCareerRepository({ storage: localStorage }).readContinue();
      if (!raw) return false;
      const saved = extractGameStateFromStoredSave(JSON.parse(raw));
      set({ gameState: hydrateLoadedGameState(saved), currentSaveKey: null });
      return true;
    } catch (e) {
      console.error("loadLocal() failed:", e);
      return false;
    }
  },

  hasAnySave: () => {
    try {
      return createLegacyCareerRepository({ storage: localStorage }).hasAnySave();
    } catch {
      return false;
    }
  },

  loadLastPlayed: () => {
    if (get().loadLocal()) return true;
    try {
      const remembered = localStorage.getItem(LAST_SAVE_KEY);
      if (remembered && get().loadFromKey(remembered)) return true;
      const latest = latestManualSaveKey();
      return latest ? Boolean(get().loadFromKey(latest)) : false;
    } catch (e) {
      console.error("loadLastPlayed() failed:", e);
      return false;
    }
  },

  getLastSaveMeta: () => {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return { slot: 1, dateISO: parsed.currentDateISO ?? "1980-01-01" };
    } catch {
      return null;
    }
  },

  loadGame: (gs) => {
    if (!gs || typeof gs !== "object") return null;
    const migrated = extractGameStateFromStoredSave(gs);
    set({ gameState: hydrateLoadedGameState(migrated), currentSaveKey: null });
    // An explicit load is authoritative; an older tab journal must not
    // overwrite it on the next refresh, even within the same career.
    clearSessionRecoverySnapshot(
      typeof sessionStorage === "undefined" ? null : sessionStorage,
      SESSION_RECOVERY_KEY
    );
    return migrated;
  },

  saveGame: (options) => {
    const gs = get().gameState || {};
    try {
      const light = makeLightSnapshot(gs);
      const name = String(options?.name || "").trim() || defaultSaveName(gs);
      const meta = {
        name,
        version: GAME_VERSION,
        schemaVersion: SAVE_SCHEMA_VERSION,
        gameVersion: GAME_VERSION,
        seed: light.saveMeta?.seed ?? null,
        savedAt: nowIso(),
      };
      const result = createLegacyCareerRepository({
        storage: localStorage,
        manualWriter: writeManualSave,
      }).saveManual({
        gameState: light,
        meta,
        overwriteKey: options?.overwriteKey || null,
      });
      if (result.ok) set({ currentSaveKey: result.key });
      return result;
    } catch (error) {
      console.warn("saveGame failed:", error);
      return {
        ok: false,
        key: null,
        error: isSaveQuotaError(error)
          ? "Browser storage is full. The save was not written. Existing saves were preserved."
          : String(error?.message || error || "Save failed."),
      };
    }
  },

  quickSave: () => {
    const gs = get().gameState || {};
    const base = defaultSaveName(gs);
    const hhmm = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    const overwrite = get().currentSaveKey;
    return get().saveGame({ name: `${base} — ${hhmm}`, overwriteKey: overwrite || undefined });
  },

  getLastSaveKey: () => {
    try {
      return createLegacyCareerRepository({ storage: localStorage }).getLastManualSaveKey();
    } catch { return null; }
  },

  loadFromKey: (key) => {
    if (!key) return null;
    try {
      const raw = createLegacyCareerRepository({ storage: localStorage }).readSlot(key);
      if (!raw) return null;
      const obj = safeJSONParse(raw);
      if (!obj || typeof obj !== "object") return null;
      const gs = extractGameStateFromStoredSave(obj);
      if (gs && typeof gs === "object") {
        set({ gameState: hydrateLoadedGameState(gs), currentSaveKey: key });
        clearSessionRecoverySnapshot(
          typeof sessionStorage === "undefined" ? null : sessionStorage,
          SESSION_RECOVERY_KEY
        );
        try {
          localStorage.setItem(LAST_SAVE_KEY, key);
          // Loading a manual/imported save must also become the active Continue
          // snapshot, otherwise Continue can reopen a different career.
          setRollingSnapshot( JSON.stringify(makeLightSnapshot(gs)));
        } catch {}
        return gs;
      }
    } catch (e) {
      console.warn("loadFromKey failed:", e);
    }
    return null;
  },

  // ====== Queue de eventos (ex.: ações de piloto) ======
  queueEvent: (ev) => {
    const getS = get;
    const setS = set;

    const gs = getS().gameState;
    const today = (gs?.currentDateISO || new Date().toISOString()).slice(0,10);

    const scheduled = {
      id: ev.id || `ev_${Date.now()}_${Math.random().toString(36).slice(2,7)}`,
      type: ev.type || "driver_action",
      title: ev.title || "Action",
      participants: Array.isArray(ev.participants) ? ev.participants : (ev.participants ? [ev.participants] : []),
      meta: ev.meta || {},
      effects: Array.isArray(ev.effects) ? ev.effects : [],
      dateISO: ev.dateISO || addDaysISO(today, 1),
      done: false,
    };

    const queue = Array.isArray(gs.eventsQueue) ? gs.eventsQueue.slice() : [];
    queue.push(scheduled);

    setS((state) => ({
      gameState: {
        ...state.gameState,
        eventsQueue: queue,
      }
    }));

    const who = scheduled?.meta?.driverName || "";
    getS().pushToast({
      title: "Action scheduled for tomorrow",
      description: `${scheduled.title}${who ? ` • ${who}` : ""} → ${scheduled.dateISO}`,
      type: "success",
      ttl: 2600,
    });
  },

  ...createRaceWeekendActions(set, get),

  /** ===================== AVANÇAR ATÉ BREAK ===================== */
  advanceOneDayUntilBreak: async () => {
    let s=get().gameState;
    if(!s)return {oldDate:null,newDate:null,roundChanged:false,round:0};

    const currentWeekend=s?.raceWeekendState;
    if(currentWeekend&&["practice","qualifying","race"].includes(String(currentWeekend.phase))){
      return {
        oldDate:clampISO(s.currentDateISO),
        newDate:clampISO(s.currentDateISO),
        roundChanged:false,
        round:s.currentRound??0,
        breakReason:"race_weekend",
        raceWeekendPhase:currentWeekend.phase,
      };
    }

    const baseISO=clampISO(s.currentDateISO||firstDayISO(s.activeYear||1980));
    const newISO=addDaysISO(baseISO,1);
    if(seasonReviewBlocksRollover(s,newISO)){
      // The calendar year ends here until the player confirms the next season
      // from the season review (objectives, finances, pending decisions).
      set({gameState:{...s,showSeasonSummary:true}});
      return {
        oldDate:baseISO,
        newDate:baseISO,
        roundChanged:false,
        round:s.currentRound??0,
        breakReason:"season_review",
      };
    }
    const startingRound=Number(s.currentRound??0);
    s=await autosimUnemployedRaceForDay({...s,currentDateISO:newISO});
    const round=s.currentRound??0;
    const nextGP=s.calendar?.[round]??null;
    const nextISO=gpDateISO(nextGP);

    let roundChanged=Number(round)!==startingRound;
    let newRound=round;

    if(nextISO){
      const tNew=parseISO(newISO).getTime();
      const tNext=parseISO(nextISO).getTime();
      if(isFinite(tNew)&&isFinite(tNext)&&tNew>tNext){
        const lastIdx=Math.max(0,(s.calendar?.length||1)-1);
        newRound=Math.min(round+1,lastIdx);
        roundChanged=newRound!==round;
      }
    }

    let updated={...s,currentDateISO:newISO,currentRound:newRound};
    const nextCalendarYear=Number(String(newISO).slice(0,4));
    if(Number.isInteger(nextCalendarYear)&&nextCalendarYear>Number(s.activeYear||0)){
      updated=rolloverSeasonPure(s,nextCalendarYear);
      newRound=0;
      roundChanged=true;
    }

    updated=await applyDailyWorldSystems(updated);

    let weekendBreak=null;
    try {
      const canControlWeekend=!updated?.manager||playerManagerIsActiveTeamPrincipal(updated);
      if(canControlWeekend){
        const mod=await import("@/engine/RaceWeekendEngine");
        updated=mod.syncRaceWeekendPhaseForDate(updated,updated.currentDateISO);

        const roundNow=updated.currentRound??0;
        const gp=updated.calendar?.[roundNow]??null;
        if(mod.shouldCreateWeekendForDate(updated,{roundIndex:roundNow,gp,dateISO:updated.currentDateISO})){
          updated=mod.createRaceWeekendState(updated,{roundIndex:roundNow,gp});
        }
        const phase=String(updated?.raceWeekendState?.phase||"");
        if(["practice","qualifying","race"].includes(phase)){
          weekendBreak={breakReason:"race_weekend",raceWeekendPhase:phase};
        }
      }else{
        updated={...updated,raceWeekendState:null,raceEntryState:null};
      }
    } catch(e){
      console.error("[RaceWeekend] state sync failed:",e);
      throw dailyPipelineFailure("RaceWeekend state sync",e);
    }

    set({gameState:updated});

    try {
      const gs=get().gameState||updated||{};
      const lastIdx=Math.max(0,(gs.calendar?.length||1)-1);
      const lastRaceISO=gpDateISO(gs.calendar?.[lastIdx]);
      const todayISO=clampISO(gs.currentDateISO);
      const yearNow=gs.activeYear||gs.seasonYear||gs.season||null;
      const canTrigger=lastRaceISO&&todayISO>lastRaceISO&&gs._seasonFinishedAt!==yearNow;
      if(canTrigger){
        set({gameState:{...gs,_seasonFinishedAt:yearNow,showSeasonSummary:true}});
        updated=get().gameState;
      }
    } catch(e){
      console.warn("end-of-season check failed:",e);
    }

    try {
      writeRollingAutosave(updated);
    } catch(error) {
      console.warn("[Autosave] daily checkpoint failed:",error);
    }

    return {
      oldDate:baseISO,
      newDate:newISO,
      roundChanged,
      round:newRound,
      ...(weekendBreak||{}),
    };
  },

  /* ======================= SELECTORS ======================= */
  selectDriverById: (id) => {
    const s = get().gameState;
    return (s.drivers || []).find(d => String(d.driver_id) === String(id));
  },
  selectContractByDriverId: (id) => {
    const s = get().gameState;
    return (s.contracts || []).find(c =>
      String(pick(c, ["driver_id"])) === String(id) &&
      String(getYearNumber(c)) === String(s.activeYear) &&
      (c.status || "active") === "active"
    );
  },
  selectDriverStats: (id) => get().gameState.driverStats?.[id],
  selectDriverCareer: (id) => get().gameState.driverCareer?.[id] || [],
  selectDriverAttributes: (id) => {
    const dict = get().gameState.driverAttributes;
    if (dict && dict[id]) return dict[id];
    const ratings = get().gameState.driverRatings || [];
    const rec = ratings.find(r => String(r.driver_id) === String(id));
    return rec || null;
  },
  selectDriverAttrLog: (id) => {
    const s = get().gameState;
    const dict = s.driverAttrLog || {};
    const key = String(id).match(/(\d+)/)?.[1]?.padStart(4, "0") || String(id);
    return Array.isArray(dict[key]) ? dict[key] : [];
  },
  getTyresForYear: (year, category) => {
    const st = get().gameState;
    const list = filterByYear(st.dbTyres || [], year).length
      ? filterByYear(st.dbTyres || [], year)
      : filterByYearRange(st.dbTyres || [], year);
    return category ? list.filter(t => String(t.category).toLowerCase() === String(category).toLowerCase()) : list;
  },
  getPointsForYear: (year) => {
    const st = get().gameState;
    const rec = (() => {
      const ex = filterByYear(st.dbPointsSystems || [], year);
      if (ex.length) return ex[0];
      const rg = filterByYearRange(st.dbPointsSystems || [], year);
      return rg.length ? rg[0] : null;
    })();
    if (!rec) return [9,6,4,3,2,1];
    const places = Array.isArray(rec.places_csv) ? rec.places_csv : String(rec.places_csv || "").split(",").map(s => s.trim()).filter(Boolean);
    return places.map(Number).filter(n => Number.isFinite(n));
  },
  getAgendaBlocksForYear: (year) => {
    const st = get().gameState;
    const ex = filterByYear(st.dbAgendaBlocks || [], year);
    const rg = filterByYearRange(st.dbAgendaBlocks || [], year);
    return ex.length ? ex : rg;
  },
}));

function restoreRollingSessionAtStartup() {
  try {
    if (typeof localStorage === "undefined") return false;
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const saved = extractGameStateFromStoredSave(JSON.parse(raw));
    if (!saved || typeof saved !== "object") return false;
    const recovered = applySessionRecoverySnapshot(saved, sessionRecoverySnapshot());
    useGame.setState({
      gameState: hydrateLoadedGameState(recovered),
      currentSaveKey: null,
    });
    return true;
  } catch (error) {
    console.warn("startup session recovery failed:", error);
    return false;
  }
}

// Browser refresh must restore the active Save World before App/DatabaseBinder
// can seed default historical state. This preserves team, in-game date and
// in-progress Race Weekend state across refreshes.
restoreRollingSessionAtStartup();
