import { DCA, RADIUS_NM } from "./airport";

export interface Plane {
  hex: string;
  flight: string;
  lat: number;
  lon: number;
  track: number;
  /** False when the feed gave no heading (typically parked aircraft), so `track` is a placeholder. */
  hasTrack: boolean;
  /** Ground speed in knots. */
  gs: number;
  onGround: boolean;
  /** Registration (tail number), e.g. N123AA. */
  reg: string;
  /** ICAO type code, e.g. A319. */
  type: string;
  /** Long type name, e.g. AIRBUS A-319. */
  typeName: string;
  operator: string;
  /** Barometric altitude in feet, or null on the ground. */
  altFt: number | null;
  /** Climb (+) or descent (-) in feet per minute. */
  vRate: number;
  /** How old this aircraft's position already is, in seconds (parked or briefly out of range aircraft report older positions). */
  ageS: number;
}

interface AdsbAircraft {
  hex: string;
  flight?: string;
  lat?: number;
  lon?: number;
  track?: number;
  gs?: number;
  alt_baro?: number | "ground";
  baro_rate?: number;
  /** Seconds since this aircraft's position was last updated. */
  seen_pos?: number;
  r?: string;
  t?: string;
  desc?: string;
  ownOp?: string;
}

// adsb.lol (via the /api/adsb proxy, see vite.config.ts): aircraft within RADIUS_NM of DCA.
export interface Feed {
  planes: Plane[];
  /** How old the data already was when it arrived: the proxy can serve a cached answer when the upstream is refusing requests. */
  ageMs: number;
}

export async function fetchPlanes(): Promise<Feed> {
  const url = `/api/adsb/v2/lat/${DCA.lat}/lon/${DCA.lon}/dist/${RADIUS_NM}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`adsb ${res.status}`);
  const data = (await res.json()) as { ac?: AdsbAircraft[]; aircraft?: AdsbAircraft[] };
  // adsb.lol lists them under `ac`; adsb.fi used `aircraft`.
  const planes = (data.ac ?? data.aircraft ?? [])
    .filter((a) => a.lat !== undefined && a.lon !== undefined)
    .map((a) => ({
      hex: a.hex,
      flight: (a.flight ?? "").trim(),
      lat: a.lat!,
      lon: a.lon!,
      track: a.track ?? 0,
      hasTrack: a.track !== undefined,
      gs: a.gs ?? 0,
      onGround: a.alt_baro === "ground",
      reg: a.r ?? "",
      type: a.t ?? "",
      typeName: a.desc ?? "",
      operator: a.ownOp ?? "",
      altFt: typeof a.alt_baro === "number" ? a.alt_baro : null,
      vRate: a.baro_rate ?? 0,
      ageS: a.seen_pos ?? 0,
    }));
  return { planes, ageMs: Number(res.headers.get("X-Data-Age") ?? 0) * 1000 };
}
