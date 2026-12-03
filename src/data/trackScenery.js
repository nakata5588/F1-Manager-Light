// src/data/trackScenery.js
// Registry of hand-authored, presentation-only race-view scenery, keyed by
// track package id. Tracks without an entry get fully procedural scenery.

import { BUENOS_AIRES_1974_1981_SCENERY } from "./tracks/tr_0018_1974_1981.scenery.js";

export const TRACK_SCENERY=Object.freeze({
  [BUENOS_AIRES_1974_1981_SCENERY.package_id]:BUENOS_AIRES_1974_1981_SCENERY,
});

export function trackSceneryForPackage(packageId){
  return TRACK_SCENERY[String(packageId||"")]||null;
}
