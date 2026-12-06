import type { Plane } from "./planes";

export interface Route {
  airline: string;
  origin: string;
  destination: string;
}

const routes = new Map<string, Promise<Route | null>>();

// Origin and destination for a callsign from adsbdb. Routes are keyed by callsign, so they can be stale or wrong when a
// flight number is reused, and the panel says so.
export function lookupRoute(callsign: string): Promise<Route | null> {
  const key = callsign.trim();
  if (!key) return Promise.resolve(null);
  let cached = routes.get(key);
  if (!cached) {
    cached = fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(key)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const r = data?.response?.flightroute;
        if (!r) return null;
        const place = (a: { municipality: string; iata_code: string }) => `${a.municipality} (${a.iata_code})`;
        return { airline: r.airline?.name ?? "", origin: place(r.origin), destination: place(r.destination) };
      })
      .catch(() => null);
    routes.set(key, cached);
  }
  return cached;
}

const KT_TO_MPH = 1.15078;

/** What the aircraft is doing, in plain words. */
export function describeStatus(p: Plane, distanceFromAirportM: number): string {
  const mph = Math.round(p.gs * KT_TO_MPH);
  if (p.onGround) {
    if (p.gs < 2) return "Parked";
    if (p.gs > 40) return `Rolling on the runway, ${mph} mph`;
    return `Taxiing, ${mph} mph`;
  }
  const alt = p.altFt ?? 0;
  const feet = `${alt.toLocaleString("en-US")} ft`;
  const near = distanceFromAirportM < 10_000 && alt < 4_000;
  if (p.vRate < -300) return `${near ? "Arriving" : "Descending"}, ${feet}, ${mph} mph`;
  if (p.vRate > 300) return `${near ? "Departing" : "Climbing"}, ${feet}, ${mph} mph`;
  return `Flying level, ${feet}, ${mph} mph`;
}
