import type { FlightRecord, Flights } from "./flights-types";

// Recorded arrivals and departures at DCA from the OpenSky Network (https://opensky-network.org), which works out each flight's
// airports from where it was first and last heard on ADS-B. Matched by transponder code, so unlike a flight-number lookup it
// cannot pick up a different leg of the same flight number.
//
// OpenSky only accepts its OAuth2 client-credentials login; the account's client id and secret live in Cloudflare secrets.

const TOKEN_URL = "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";
const API = "https://opensky-network.org/api/flights";
const AIRPORT = "KDCA";
const WINDOW_SECONDS = 12 * 60 * 60;

type Fetcher = typeof fetch;

export interface Credentials {
  clientId: string;
  clientSecret: string;
}

/** A token is good for 30 minutes; the caller keeps it. */
export async function getToken(c: Credentials, fetcher: Fetcher = fetch): Promise<string> {
  const res = await fetcher(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: c.clientId, client_secret: c.clientSecret }),
  });
  if (!res.ok) throw new Error(`OpenSky login ${res.status}`);
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("OpenSky login returned no token");
  return data.access_token;
}

interface OpenSkyFlight {
  icao24: string;
  callsign: string | null;
  firstSeen: number;
  lastSeen: number;
  estDepartureAirport: string | null;
  estArrivalAirport: string | null;
}

/** Keep only what the site uses. */
export function slim(flights: OpenSkyFlight[]): FlightRecord[] {
  return flights.map((f) => ({
    icao24: f.icao24.toLowerCase(),
    callsign: (f.callsign ?? "").trim(),
    first: f.firstSeen,
    last: f.lastSeen,
    from: f.estDepartureAirport || null,
    to: f.estArrivalAirport || null,
  }));
}

/** Each call costs OpenSky credits (30 at last count), so this makes exactly two. A 401 means the token expired: the caller retries with a new one. */
export async function loadFlights(token: string, nowSeconds: number, fetcher: Fetcher = fetch): Promise<Flights> {
  const get = async (kind: "arrival" | "departure") => {
    const url = `${API}/${kind}?airport=${AIRPORT}&begin=${nowSeconds - WINDOW_SECONDS}&end=${nowSeconds}`;
    const res = await fetcher(url, { headers: { Authorization: `Bearer ${token}`, "User-Agent": "dca-replica (github.com/kimberlymcm/dca-replica)" } });
    if (res.status === 404) return []; // OpenSky answers 404 when there are no flights in the window
    if (!res.ok) throw new HttpError(res.status, `OpenSky ${kind} ${res.status}`);
    return slim((await res.json()) as OpenSkyFlight[]);
  };
  const arrivals = await get("arrival");
  const departures = await get("departure");
  return { generatedAt: nowSeconds, arrivals, departures };
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
