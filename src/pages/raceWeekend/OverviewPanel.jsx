// src/pages/raceWeekend/OverviewPanel.jsx
// Weekend overview: weather, forecast and weekend impact.
import React from "react";

import { weatherStateLabel, WeatherStateIcon } from "./format.jsx";

export default function OverviewPanel({
  activeWindow,
  weatherObserved,
  weatherSessionRows,
  weekend,
  weekendWeather,
}){
  return <>
    {activeWindow==="overview"&&weekendWeather&&(
      <div className="rounded-xl border border-white/10 bg-[#11161f] p-5 shadow-xl">
        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
          <div>
            <h3 className="font-semibold">Weekend Weather Centre</h3>
            <p className="text-sm text-slate-400 mt-1">
              Forecasts are estimates. Actual conditions are fixed in the Save, while forecast confidence improves as the weekend progresses.
            </p>
          </div>
          <div className="text-xs text-slate-500 md:text-right">
            <div>Team forecast capability {Math.round(Number(weekendWeather.forecast_accuracy||0)*100)}%</div>
            <div>Revision {Number(weekendWeather.forecast_revision||0)+1}</div>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {weatherSessionRows.map((session)=>{
            const sid=String(session.id);
            const actual=weekendWeather.sessions?.[sid];
            const forecast=weekendWeather.forecast?.[sid];
            const current=String(weekend.active_session_id||"")===sid&&["practice","qualifying","race"].includes(String(weekend.phase));
            const known=weatherObserved.has(sid)||current;
            const state=known?actual?.state:forecast?.predicted_state;
            return <div key={sid} className={"border rounded-xl p-3 "+(current?"ring-2 ring-slate-300":"")}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium text-sm">{session.label}</div>
                  <div className="text-xs text-slate-500">{session.dateISO}</div>
                </div>
                <span className={"text-[11px] rounded px-2 py-1 "+(known?"bg-emerald-500/15 text-emerald-300":"bg-blue-500/15 text-blue-300")}>
                  {current?"LIVE":known?"OBSERVED":"FORECAST"}
                </span>
              </div>
              <div className="mt-3 flex items-center gap-2 font-semibold">
                <span className="text-sky-300"><WeatherStateIcon state={state}/></span>
                <span>{weatherStateLabel(state)}</span>
              </div>
              {known?<div className="mt-2 grid grid-cols-2 gap-1 text-xs text-slate-400">
                <div>Air {Number(actual?.environment?.start_air_temp_c??actual?.air_temp_c??0).toFixed(1)}→{Number(actual?.environment?.end_air_temp_c??actual?.air_temp_c??0).toFixed(1)}°C</div>
                <div>Track {Number(actual?.environment?.start_track_temp_c??actual?.track_temp_c??0).toFixed(1)}→{Number(actual?.environment?.end_track_temp_c??actual?.track_temp_c??0).toFixed(1)}°C</div>
                <div>Wetness {Math.round(Number(actual?.track?.start_wetness||0)*100)}→{Math.round(Number(actual?.track?.end_wetness??actual?.track?.start_wetness??0)*100)}%</div>
                <div>Grip {Number(actual?.track?.start_grip_index??actual?.track?.grip_index??0).toFixed(0)}→{Number(actual?.track?.end_grip_index??actual?.track?.grip_index??0).toFixed(0)}/100</div>
                <div>Rubber {Number(actual?.track?.start_rubber_level??actual?.track?.rubber_level??0).toFixed(0)}→{Number(actual?.track?.end_rubber_level??actual?.track?.rubber_level??0).toFixed(0)}%</div>
                <div>Rain {Math.round(Number(actual?.rain_intensity||0)*100)}% · {String(actual?.rain_band||"NONE").replaceAll("_"," ").toLowerCase()}</div>
                <div>Visibility {Number(actual?.environment?.start_visibility_index??actual?.visibility_index??100).toFixed(0)}→{Number(actual?.environment?.end_visibility_index??actual?.visibility_index??100).toFixed(0)}%</div>
                <div>Spray Intensity {Math.round(Number(actual?.environment?.end_spray_index??actual?.spray_index??0)*100)}% · {String(actual?.environment?.spray_band||"NONE").replaceAll("_"," ").toLowerCase()}</div>
              </div>:<div className="mt-2 text-xs text-slate-400">
                Rain {Number(forecast?.rain_chance_pct||0).toFixed(0)}% · Air {Number(forecast?.air_temp_c||0).toFixed(1)}°C ±{Number(forecast?.temperature_range_c||0).toFixed(1)} · confidence {Number(forecast?.confidence_pct||0).toFixed(0)}%
              </div>}
            </div>;
          })}
        </div>
      </div>
    )}
  </>;
}
