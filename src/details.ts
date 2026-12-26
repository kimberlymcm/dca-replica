import { DCA } from "./airport";
import { matchFlights, type Schedule } from "./schedule";
import type { Plane } from "./planes";

export interface AirportRef {
  iata: string;
  city: string;
  lat: number;
  lon: number;
}

export interface Route {
  airline: string;
  origin: AirportRef;
  destination: AirportRef;
}

const routes = new Map<string, Promise<Route | null>>();

// Origin and destination for a callsign from adsbdb. The database is keyed by flight number, and airlines reuse a number for several
// legs of one itinerary and across schedule changes, so the route it returns is often not the one a plane is flying right now.
// checkRoute() below tests it against where the plane actually is.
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
        const place = (a: { municipality: string; iata_code: string; latitude: number; longitude: number }): AirportRef => ({
          iata: a.iata_code,
          city: a.municipality,
          lat: a.latitude,
          lon: a.longitude,
        });
        return { airline: r.airline?.name ?? "", origin: place(r.origin), destination: place(r.destination) };
      })
      .catch(() => null);
    routes.set(key, cached);
  }
  return cached;
}

// --- Is the route believable for where this plane is? --------------------------------------------------------------------

const EARTH_NM = 3440.065;
const rad = (deg: number) => (deg * Math.PI) / 180;
type Point = { lat: number; lon: number };

function distanceNm(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_NM * Math.asin(Math.sqrt(h));
}

function bearingDeg(a: Point, b: Point): number {
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const angleBetween = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** How far a point is from the great-circle path between two airports (nm), and how far along it (0 at the first, 1 at the second). */
function alongPath(from: Point, to: Point, p: Point): { crossNm: number; along: number } {
  const d13 = distanceNm(from, p) / EARTH_NM;
  const t13 = rad(bearingDeg(from, p));
  const t12 = rad(bearingDeg(from, to));
  const total = distanceNm(from, to) / EARTH_NM;
  const cross = Math.asin(Math.sin(d13) * Math.sin(t13 - t12));
  let along = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(cross))));
  if (Math.cos(t13 - t12) < 0) along = -along;
  return { crossNm: Math.abs(cross) * EARTH_NM, along: total > 0 ? along / total : 0 };
}

/** A plane on the ground or low must be at one end of its route; one in the air must be on the line between the two ends. */
const AT_AIRPORT_NM = 8;
const OFF_ROUTE_NM = 35;
const LOW_FT = 2500;
/** Within this distance of DCA, a flight that touches DCA is either arriving or leaving, and we can tell which. */
const NEAR_DCA_NM = 30;
/** A climb or descent of at least this many feet a minute counts as climbing or descending. */
const CLIMB_FPM = 400;

export interface RouteCheck {
  /** False when the database's route does not fit where the plane is, so it must not be shown as this plane's route. */
  ok: boolean;
  origin: AirportRef;
  destination: AirportRef;
}

export function checkRoute(route: Route, p: Plane): RouteCheck {
  const here: Point = { lat: p.lat, lon: p.lon };
  const low = p.onGround || (p.altFt ?? Infinity) < LOW_FT;
  let ok: boolean;
  if (low) {
    ok = Math.min(distanceNm(here, route.origin), distanceNm(here, route.destination)) <= AT_AIRPORT_NM;
  } else {
    const { crossNm, along } = alongPath(route.origin, route.destination, here);
    ok = crossNm <= OFF_ROUTE_NM && along >= -0.05 && along <= 1.05;
  }
  let { origin, destination } = route;

  // A plane in the air close to DCA on a flight that touches DCA is arriving or leaving. Climbing or descending settles it, since
  // arrivals are often vectored out and back and heading alone would mislead; heading is only used when the plane is level.
  if (ok && !p.onGround && distanceNm(here, DCA) < NEAR_DCA_NM && (origin.iata === "DCA" || destination.iata === "DCA")) {
    const other = origin.iata === "DCA" ? destination : origin;
    const dca = origin.iata === "DCA" ? origin : destination;
    let arriving: boolean | null = null;
    if (p.vRate <= -CLIMB_FPM) arriving = true;
    else if (p.vRate >= CLIMB_FPM) arriving = false;
    else if (p.hasTrack) {
      const towardDca = angleBetween(p.track, bearingDeg(here, DCA));
      if (towardDca < 45) arriving = true;
      else if (towardDca > 135) arriving = false;
    }
    if (arriving === true) [origin, destination] = [other, dca];
    else if (arriving === false) [origin, destination] = [dca, other];
  }
  return { ok, origin, destination };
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

// --- What the panel says about where the plane is coming from and going to ----------------------------------------------

export interface RouteDisplay {
  rows: string[];
  note: string;
}

const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const place = (a: { iata: string; city: string }) => `${a.city} (${a.iata})`;
const DCA_PLACE = { iata: "DCA", city: "Washington" };

/** What the plane is doing, as far as its trip goes: sitting at DCA, coming in, or going out. */
type Phase = "at DCA" | "arriving" | "departing" | "unknown";

function phaseOf(p: Plane): Phase {
  const here: Point = { lat: p.lat, lon: p.lon };
  // On the ground at DCA, or on the runway itself (a plane rolling out reports as airborne at a few feet, sometimes below zero). A plane
  // just off the runway and climbing is in the air, and leaving.
  const onRunway = distanceNm(here, DCA) < 1.5 && (p.altFt ?? Infinity) < 150;
  if (p.onGround || onRunway) return distanceNm(here, DCA) < 3 ? "at DCA" : "unknown";
  if (p.vRate <= -CLIMB_FPM) return "arriving";
  if (p.vRate >= CLIMB_FPM) return "departing";
  if (p.hasTrack) {
    const towardDca = angleBetween(p.track, bearingDeg(here, DCA));
    if (towardDca < 45) return "arriving";
    if (towardDca > 135) return "departing";
  }
  return "unknown";
}

/**
 * The most trustworthy account of a plane's trip that we have.
 *
 * First choice is DCA's flight board (AeroDataBox), matched by transponder code or call sign and then by time, because flight numbers
 * are reused through the day. For a plane at DCA that gives where it last came from and where it goes next; for one coming in or
 * going out, the flight it is on.
 *
 * Otherwise the free flight-number schedule, shown only if it fits where the plane is (checkRoute). If not, the panel says the route is
 * not confirmed instead of showing one that cannot be true.
 */
export function describeRoute(p: Plane, route: Route | null | undefined, schedule: Schedule | null, nowSeconds = Date.now() / 1000): RouteDisplay {
  const phase = phaseOf(p);
  const rows: string[] = [];
  let boardUsed = false;
  let by = "";

  const m = schedule ? matchFlights(p.flight, p.hex, schedule, nowSeconds) : null;
  if (m) {
    by = m.by;
    if (phase === "at DCA") {
      // The board's status lags by a few minutes, so a plane already on the ground at DCA whose arrival is due about now has just landed.
      const arrival = m.landed ?? (m.due && (m.due.runway ?? m.due.revised ?? m.due.scheduled) < nowSeconds + 20 * 60 ? m.due : undefined);
      if (arrival) rows.push(`Arrived from ${place(arrival.other)} at ${clock(arrival.runway ?? arrival.revised ?? arrival.scheduled)}`);
      if (m.next) rows.push(`Next flight: ${place(DCA_PLACE)} → ${place(m.next.other)}, ${m.next.status === "Departed" ? "left" : "due out"} ${clock(m.next.revised ?? m.next.scheduled)}`);
    } else if (phase === "arriving") {
      const f = m.due ?? m.landed;
      if (f) rows.push(`Arriving from ${place(f.other)}, due ${clock(f.revised ?? f.scheduled)}`);
    } else if (phase === "departing") {
      const f = m.departed ?? m.next;
      if (f) rows.push(`Departed ${place(DCA_PLACE)} at ${clock(f.runway ?? f.revised ?? f.scheduled)}, heading to ${place(f.other)}`);
    }
    boardUsed = rows.length > 0;
  }

  // The free flight-number schedule, checked against where the plane is, only when the board had nothing for this plane.
  const check = !boardUsed && route ? checkRoute(route, p) : null;
  if (!boardUsed) {
    if (route === undefined && !schedule) rows.push("Looking up route…");
    else if (check?.ok) rows.push(`${place(check.origin)} → ${place(check.destination)}`);
    else if (route !== undefined) rows.push(route === null ? "Route not available" : "Route not confirmed");
  }

  let note = "";
  if (boardUsed) note = `From DCA's flight board (AeroDataBox), matched by ${by}.`;
  else if (check?.ok) note = "From the flight-number schedule; it fits where the plane is now.";
  else if (route === null) note = "No route is on file for this flight number.";
  else if (route) note = `The schedule lists ${route.origin.iata} → ${route.destination.iata} for this flight number, which does not fit where this plane is, so it is not shown.`;
  return { rows, note };
}
