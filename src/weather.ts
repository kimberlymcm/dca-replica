export interface Weather {
  raw: string;
  tempC: number;
  windDir: number | "VRB";
  windKt: number;
  visibility: string;
  flightCategory: string;
  clouds: { cover: string; base: number }[];
  observed: Date;
}

interface MetarResponse {
  rawOb: string;
  temp: number;
  wdir: number | "VRB";
  wspd: number;
  visib: string | number;
  fltCat: string;
  clouds: { cover: string; base: number }[];
  obsTime: number;
}

// Latest METAR for KDCA from aviationweather.gov (via the /api/wx proxy, see vite.config.ts).
export async function fetchWeather(): Promise<Weather> {
  const res = await fetch("/api/wx/metar?ids=KDCA&format=json");
  if (!res.ok) throw new Error(`aviationweather ${res.status}`);
  const [m] = (await res.json()) as MetarResponse[];
  if (!m) throw new Error("no METAR for KDCA");
  return {
    raw: m.rawOb,
    tempC: m.temp,
    windDir: m.wdir,
    windKt: m.wspd,
    visibility: String(m.visib),
    flightCategory: m.fltCat,
    clouds: m.clouds,
    observed: new Date(m.obsTime * 1000),
  };
}

const COVER_LABEL: Record<string, string> = {
  SKC: "Clear skies",
  CLR: "Clear skies",
  FEW: "A few clouds",
  SCT: "Scattered clouds",
  BKN: "Mostly cloudy",
  OVC: "Overcast",
  VV: "Fog or heavy cloud",
};
const COVER_RANK = ["SKC", "CLR", "FEW", "SCT", "BKN", "OVC", "VV"];

const CATEGORY_LABEL: Record<string, string> = {
  VFR: "Good flying weather",
  MVFR: "Marginal flying weather",
  IFR: "Poor visibility",
  LIFR: "Very poor visibility",
};

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

const KT_TO_MPH = 1.15078;

export interface WeatherText {
  headline: string;
  wind: string;
  sky: string;
  category: string;
  categoryLabel: string;
}

// Plain-English summary of a METAR: °F, mph, miles, and words instead of codes.
export function describeWeather(w: Weather): WeatherText {
  const tempF = Math.round((w.tempC * 9) / 5 + 32);

  const top = [...w.clouds].sort((a, b) => COVER_RANK.indexOf(b.cover) - COVER_RANK.indexOf(a.cover))[0];
  const cover = top ? (COVER_LABEL[top.cover] ?? "Cloudy") : "Clear skies";
  const clouds = top && top.base && top.cover !== "CLR" && top.cover !== "SKC" ? ` at ${top.base.toLocaleString("en-US")} ft` : "";

  const mph = Math.round(w.windKt * KT_TO_MPH);
  let wind: string;
  if (mph === 0) wind = "Wind: calm";
  else if (w.windDir === "VRB") wind = `Wind: light and variable, ${mph} mph`;
  else wind = `Wind: ${mph} mph from the ${COMPASS[Math.round(w.windDir / 22.5) % 16]}`;

  const vis = w.visibility.endsWith("+") ? `${w.visibility.slice(0, -1)}+ miles` : `${w.visibility} miles`;

  return {
    headline: `${tempF}°F · ${cover}`,
    wind,
    sky: `Visibility: ${vis}${clouds ? ` · Cloud base${clouds}` : ""}`,
    category: w.flightCategory,
    categoryLabel: CATEGORY_LABEL[w.flightCategory] ?? w.flightCategory,
  };
}
