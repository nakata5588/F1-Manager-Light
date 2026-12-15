// src/state/storePersistence.js
// Save keys, the rolling "Continue" snapshot, the tab-local session recovery
// journal, loading a stored save back into a game state, and the Race Weekend
// checkpoint. Used by the game store and its Race Weekend actions.
import { hydrateDriverPortraitRows } from "@/domain/driverPortraits";
import { normalizeManagerProfile } from "@/domain/managerProfile";
import { applyPlayerManagerTeamPrincipalAppointment } from "@/domain/managerEmployment";
import { prepareGameStateForSave } from "@/core/saveSafety";
import { legacyCompatibleSaveState } from "@/core/saveSections";
import { normalizeRaceWeekendResumeState, retireLegacyRaceWeekend } from "@/domain/raceWeekendResume";
import { buildSessionRecoverySnapshot } from "@/domain/sessionRecovery";
import { mergeUserSettings, readUserSettings } from "@/domain/userPreferences";
import { canonicalTeamName } from "@/domain/teamIdentity";
import { createManualSaveWriter, isSaveQuotaError } from "./manualSavePersistence.js";
import { createLegacyCareerRepository } from "./careerSaveRepository.js";

/** ===== CONSTs de save ===== */
export const SAVE_KEY = "f1hm_save";
export const SAVE_PREFIX = "f1ml_save_";
export const LAST_SAVE_KEY = "f1ml_last_save_key";
export const SESSION_RECOVERY_KEY = "f1ml_session_recovery";

/** ===== util curto ===== */
export function nowIso() { return new Date().toISOString(); }
export function defaultSaveName(gs) {
  const team = canonicalTeamName(gs?.team?.team_name || gs?.team?.name || "Save");
  const season = gs?.activeYear || gs?.seasonYear || "";
  return `${team}${season ? ` — ${season}` : ""}`;
}
export function safeJSONParse(str) { try { return JSON.parse(str); } catch { return null; } }

export const writeManualSave = createManualSaveWriter({
  savePrefix: SAVE_PREFIX,
  lastSaveKey: LAST_SAVE_KEY,
  continueKey: SAVE_KEY,
});

/** ==================== QUOTA-SAFE STORAGE ==================== */
export function makeLightSnapshot(gs) {
  // Reference, career, active race and archived Results have one ownership map.
  // Keep the v2 flat save envelope unchanged; never compact a live race here.
  return prepareGameStateForSave(legacyCompatibleSaveState(gs || {}));
}
export function setItemQuotaSafe(key, value) {
  try {
    localStorage.setItem(key, value);
    return localStorage.getItem(key) === value;
  } catch (error) {
    if (isSaveQuotaError(error)) return false;
    throw error;
  }
}
export function cleanupLegacyAutosaveDuplicate() {
  try { localStorage.removeItem("f1ml.autosave"); } catch {}
}
export function setRollingSnapshot(value) {
  cleanupLegacyAutosaveDuplicate();
  return setItemQuotaSafe(SAVE_KEY, value);
}
export function writeRollingAutosave(gs) {
  if (gs?.settings?.autosave === false) return false;
  // Build and serialize one canonical Continue snapshot. The retired
  // f1ml.autosave duplicate is cleaned by setRollingSnapshot and is never
  // written again.
  const serialized = JSON.stringify(makeLightSnapshot(gs));
  return setRollingSnapshot(serialized);
}
export function setSessionRecoverySnapshot(gs) {
  try {
    if (typeof sessionStorage === "undefined") return false;
    const snapshot = buildSessionRecoverySnapshot(gs);
    if (!snapshot) return false;
    sessionStorage.setItem(SESSION_RECOVERY_KEY, JSON.stringify(snapshot));
    return true;
  } catch (error) {
    console.warn("session recovery checkpoint failed:", error);
    return false;
  }
}
export function sessionRecoverySnapshot() {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(SESSION_RECOVERY_KEY);
    return raw ? safeJSONParse(raw) : null;
  } catch {
    return null;
  }
}

export function hydrateLoadedGameState(saved) {
  const activeYear = Number(saved?.activeYear ?? saved?.seasonYear);
  const hydrated = {
    ...saved,
    drivers: hydrateDriverPortraitRows(saved?.drivers, activeYear),
    dbDrivers: hydrateDriverPortraitRows(saved?.dbDrivers, activeYear),
    manager: normalizeManagerProfile(saved?.manager, { year: saved?.activeYear, team: saved?.team }),
    settings: mergeUserSettings({ ...(saved?.settings || {}), ...readUserSettings(), display:{...(saved?.settings?.display||{}),...(readUserSettings()?.display||{})} }),
    inbox: Array.isArray(saved?.inbox) ? saved.inbox : [],
    eventsQueue: Array.isArray(saved?.eventsQueue) ? saved.eventsQueue : [],
    driverAttrLog: saved?.driverAttrLog || {},
    driverAvailability: saved?.driverAvailability || {},
    medicalHistory: Array.isArray(saved?.medicalHistory) ? saved.medicalHistory : [],
    temporaryDriverAssignments: Array.isArray(saved?.temporaryDriverAssignments) ? saved.temporaryDriverAssignments : [],
    driverNegotiations: Array.isArray(saved?.driverNegotiations) ? saved.driverNegotiations : [],
    staffNegotiations: Array.isArray(saved?.staffNegotiations) ? saved.staffNegotiations : [],
    teamStakeholders: Array.isArray(saved?.teamStakeholders) ? saved.teamStakeholders : [],
    managerJobApplications: Array.isArray(saved?.managerJobApplications) ? saved.managerJobApplications : [],
    managerEmploymentState: saved?.managerEmploymentState && typeof saved.managerEmploymentState==="object" ? saved.managerEmploymentState : {},
    managerControlArchive: saved?.managerControlArchive && typeof saved.managerControlArchive==="object" ? saved.managerControlArchive : {},
    raceEntryState: saved?.raceEntryState || null,
    raceWeekendState: normalizeRaceWeekendResumeState(retireLegacyRaceWeekend(saved?.raceWeekendState)),
    financeLog: Array.isArray(saved?.financeLog) ? saved.financeLog : [],
    finances: saved?.finances || null,
    showSeasonSummary: false,
  };
  return applyPlayerManagerTeamPrincipalAppointment(hydrated);
}

export function latestManualSaveKey() {
  try {
    return createLegacyCareerRepository({ storage: localStorage }).latestManualSaveKey();
  } catch {
    return null;
  }
}

export function checkpointRaceWeekendState(gs) {
  try {
    const phase=String(gs?.raceWeekendState?.phase||"");
    if(!phase||phase==="completed")return false;
    const sessionOk=setSessionRecoverySnapshot(gs);
    if(gs?.settings?.autosave===false)return sessionOk;
    const light=makeLightSnapshot(gs);
    // localStorage remains the long-lived Continue snapshot. sessionStorage
    // is the tab-local refresh journal, so F5 recovery is not dependent on
    // the larger rolling write succeeding under localStorage quota pressure.
    const rollingOk=setRollingSnapshot(JSON.stringify(light));
    return rollingOk||sessionOk;
  } catch (error) {
    console.warn("race weekend checkpoint failed:",error);
    return false;
  }
}
