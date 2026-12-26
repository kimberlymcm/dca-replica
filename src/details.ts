import { DCA } from "./airport";
import { recordsFor, type Airports, type Flights } from "./flights";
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

/**
 * The most trustworthy account of a plane's trip that we have.
 *
 * First choice is the recorded flight: OpenSky's record of where this very aircraft (matched by transponder code) took off or
 * landed. It is used only when the plane's state fits it, a plane at DCA that has arrived, or a plane in the air that has left
 * DCA. Airports must be real airline airports, because OpenSky's guesses sometimes land on small airfields.
 *
 * The flight-number schedule is next, shown only if it fits where the plane is (checkRoute). Otherwise the panel says the route is
 * not confirmed instead of showing one that cannot be true.
 */
export function describeRoute(p: Plane, route: Route | null | undefined, flights: Flights | null, airports: Airports | null): RouteDisplay {
  const here: Point = { lat: p.lat, lon: p.lon };
  const nearDca = distanceNm(here, DCA) < 3 && (p.onGround || (p.altFt ?? Infinity) < LOW_FT);
  const name = (icao: string | null) => {
    const a = icao ? airports?.[icao] : undefined;
    return a ? place({ iata: a[0], city: a[1] }) : null;
  };
  const rows: string[] = [];
  let recorded = false;
  let arrivedUnknown = false;

  if (flights) {
    const { arrival, departure } = recordsFor(p.hex, flights);
    const departedSince = !!departure && (!arrival || departure.first > arrival.last);
    if (nearDca && arrival && !departedSince) {
      const from = name(arrival.from);
      rows.push(from ? `Arrived from ${from} at ${clock(arrival.last)}` : `Arrived at ${clock(arrival.last)}, origin not identified`);
      recorded = !!from;
      arrivedUnknown = !from;
    } else if (departedSince && !p.onGround && departure && departure.to === null) {
      // OpenSky only fills in a destination once a flight has ended, so a record that has one is a finished flight, not the one this
      // plane is on now. A record without one is a flight still in progress.
      rows.push(`Departed Washington (DCA) at ${clock(departure.first)}`);
      recorded = true;
    }
  }

  // The schedule, checked against where the plane is.
  const check = route ? checkRoute(route, p) : null;
  if (!recorded && route === undefined && rows.length === 0) rows.push("Looking up route…");
  if (check?.ok) {
    const fromDca = check.origin.iata === "DCA";
    // A schedule route leaving DCA, shown for a plane that has just arrived, is its next flight, not the one it came in on.
    if (!recorded && arrivedUnknown && fromDca) rows.push(`Next flight: ${place(check.origin)} → ${place(check.destination)} (scheduled)`);
    else if (!recorded) rows.push(`${place(check.origin)} → ${place(check.destination)}`);
    else if (fromDca && nearDca) rows.push(`Next flight: ${place(check.origin)} → ${place(check.destination)} (scheduled)`);
    else if (fromDca && !p.onGround) rows.push(`Heading to ${place(check.destination)} (scheduled)`);
  } else if (!recorded && !arrivedUnknown && route !== undefined) {
    rows.push(route === null ? "Route not available" : "Route not confirmed");
  }

  let note = "";
  if (recorded) note = "Arrival and departure are from recorded flights (OpenSky), matched to this aircraft.";
  else if (check?.ok) note = "From the flight-number schedule; it fits where the plane is now.";
  else if (route === null) note = "No route is on file for this flight number.";
  else if (route) note = `The schedule lists ${route.origin.iata} → ${route.destination.iata} for this flight number, which does not fit where this plane is, so it is not shown.`;
  return { rows, note };
}
