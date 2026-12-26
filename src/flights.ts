import type { FlightRecord, Flights } from "../server/flights-types";

export type { FlightRecord, Flights };

/** Airports with scheduled passenger service: ICAO code -> [IATA code, city]. Anything not in it is not a real airline airport. */
export type Airports = Record<string, [string, string]>;

/** Flights recorded at DCA over the last 12 hours, from our own /api/flights. Null when the site has no OpenSky account set up (503) or the call failed. */
export async function fetchFlights(): Promise<Flights | null> {
  try {
    const res = await fetch("/api/flights");
    return res.ok ? ((await res.json()) as Flights) : null;
  } catch {
    return null;
  }
}

export async function fetchAirports(): Promise<Airports | null> {
  try {
    const res = await fetch("/airports.json");
    return res.ok ? ((await res.json()) as Airports) : null;
  } catch {
    return null;
  }
}

/** The most recent arrival and departure recorded for an aircraft (by transponder code). */
export function recordsFor(hex: string, flights: Flights): { arrival?: FlightRecord; departure?: FlightRecord } {
  const code = hex.toLowerCase();
  let arrival: FlightRecord | undefined;
  let departure: FlightRecord | undefined;
  for (const a of flights.arrivals) if (a.icao24 === code && (!arrival || a.last > arrival.last)) arrival = a;
  for (const d of flights.departures) if (d.icao24 === code && (!departure || d.first > departure.first)) departure = d;
  return { arrival, departure };
}
