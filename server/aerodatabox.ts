import type { Schedule, ScheduledFlight } from "./schedule-types";

// DCA's flight board from AeroDataBox (https://aerodatabox.com), via RapidAPI. One call returns both arrivals and departures for up to
// 12 hours and costs 2 API units, and the free plan has 400 units a month, so this is called sparingly and the answer is shared.

const HOST = "aerodatabox.p.rapidapi.com";
const AIRPORT = "KDCA";
const TIME_ZONE = "America/New_York";

type Fetcher = typeof fetch;

interface Time { utc?: string }
interface Movement {
  airport?: { iata?: string; name?: string };
  scheduledTime?: Time;
  revisedTime?: Time;
  runwayTime?: Time;
}
interface BoardFlight {
  movement?: Movement;
  number?: string;
  callSign?: string;
  status?: string;
  aircraft?: { modeS?: string };
  airline?: { name?: string };
}
interface Board {
  arrivals?: BoardFlight[];
  departures?: BoardFlight[];
}

/** "2026-12-26 18:30Z" -> unix seconds. */
function seconds(time: Time | undefined): number | null {
  const utc = time?.utc;
  if (!utc) return null;
  const ms = Date.parse(utc.replace(" ", "T"));
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function convert(kind: ScheduledFlight["kind"], f: BoardFlight): ScheduledFlight | null {
  const scheduled = seconds(f.movement?.scheduledTime);
  const iata = f.movement?.airport?.iata;
  if (!f.number || scheduled === null || !iata) return null;
  return {
    kind,
    number: f.number,
    callSign: (f.callSign ?? "").trim().toUpperCase(),
    modeS: (f.aircraft?.modeS ?? "").toLowerCase(),
    airline: f.airline?.name ?? "",
    other: { iata, city: f.movement?.airport?.name ?? iata },
    scheduled,
    revised: seconds(f.movement?.revisedTime),
    runway: seconds(f.movement?.runwayTime),
    status: f.status ?? "Unknown",
  };
}

/** Turn AeroDataBox's board into the slim list the site uses. Entries missing a flight number, time or airport are dropped. */
export function parseBoard(board: Board, nowSeconds: number): Schedule {
  const flights = [
    ...(board.arrivals ?? []).map((f) => convert("arrival", f)),
    ...(board.departures ?? []).map((f) => convert("departure", f)),
  ].filter((f): f is ScheduledFlight => f !== null);
  return { generatedAt: nowSeconds, flights };
}

/** Local clock time in Washington, as the API wants it: 2026-12-26T13:05. */
function local(seconds: number): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(seconds * 1000));
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export interface Fetched {
  schedule: Schedule;
  /** API units the plan has left this month, from the response headers; null if not reported. */
  unitsRemaining: number | null;
}

/** The board from `hoursBack` before now to `hoursAhead` after it (12 hours in all at most). */
export async function fetchBoard(apiKey: string, nowSeconds: number, hoursBack: number, hoursAhead: number, fetcher: Fetcher = fetch): Promise<Fetched> {
  const from = local(nowSeconds - hoursBack * 3600);
  const to = local(nowSeconds + hoursAhead * 3600);
  const url = `https://${HOST}/flights/airports/icao/${AIRPORT}/${from}/${to}?direction=Both&withCancelled=false&withCodeshared=false&withCargo=false&withPrivate=false&withLocation=false`;
  const res = await fetcher(url, { headers: { "X-RapidAPI-Key": apiKey, "X-RapidAPI-Host": HOST } });
  if (!res.ok) throw new Error(`AeroDataBox ${res.status}`);
  const remaining = Number(res.headers.get("x-ratelimit-api-units-remaining"));
  return { schedule: parseBoard((await res.json()) as Board, nowSeconds), unitsRemaining: Number.isFinite(remaining) ? remaining : null };
}
