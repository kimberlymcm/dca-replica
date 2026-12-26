import type { Schedule, ScheduledFlight } from "../server/schedule-types";

export type { Schedule, ScheduledFlight };

/** DCA's flight board from our own /api/schedule. Null when the site has no AeroDataBox key (503) or the call failed. */
export async function fetchSchedule(): Promise<Schedule | null> {
  try {
    const res = await fetch("/api/schedule");
    return res.ok ? ((await res.json()) as Schedule) : null;
  } catch {
    return null;
  }
}

/** A flight number is reused through the day (and over several legs), so the right instance is the one closest in time to now. */
const DONE_WITHIN = 6 * 3600;
/** A flight running late has a time in the past but has not happened yet, so how far behind still counts depends on the kind. */
const LATE_DEPARTURE = 4 * 3600;
const LATE_ARRIVAL = 2 * 3600;
const AHEAD_DEPARTURE = 8 * 3600;
const AHEAD_ARRIVAL = 2.5 * 3600;

export interface Matched {
  /** The flight it last landed on, or the one due in. */
  landed?: ScheduledFlight;
  due?: ScheduledFlight;
  /** The flight it last took off on, or the next one out. */
  departed?: ScheduledFlight;
  next?: ScheduledFlight;
  /** How the aircraft was recognised: by what it broadcasts, or by its transponder code (the more exact). */
  by: "call sign" | "transponder code";
}

// The board's best estimate of when a flight happens or happened. (Its runway time is a prediction until the flight is done, so it
// is the best estimate, not proof that the flight has happened: only the status says that.)
const timeOf = (f: ScheduledFlight) => f.runway ?? f.revised ?? f.scheduled;
const isDone = (f: ScheduledFlight) => (f.kind === "arrival" ? f.status === "Arrived" : f.status === "Departed");
const isOff = (f: ScheduledFlight) => /^(Cancel|Divert)/i.test(f.status);

/** Every board entry that is this aircraft: its transponder code if the board knows it, otherwise its call sign. */
export function matchFlights(callSign: string, hex: string, schedule: Schedule, nowSeconds: number): Matched | null {
  const cs = callSign.trim().toUpperCase();
  const code = hex.toLowerCase();
  const byCode = schedule.flights.filter((f) => f.modeS && f.modeS === code);
  const byCall = cs ? schedule.flights.filter((f) => f.callSign === cs) : [];
  const mine = byCode.length ? byCode : byCall;
  if (!mine.length) return null;

  const closest = (list: ScheduledFlight[]) =>
    list.reduce<ScheduledFlight | undefined>((best, f) => (!best || Math.abs(timeOf(f) - nowSeconds) < Math.abs(timeOf(best) - nowSeconds) ? f : best), undefined);

  const arrivals = mine.filter((f) => f.kind === "arrival");
  const departures = mine.filter((f) => f.kind === "departure");
  // Done and recent enough to be this trip; or not done yet and near enough in time to be it.
  const done = (list: ScheduledFlight[]) => list.filter((f) => isDone(f) && nowSeconds - timeOf(f) < DONE_WITHIN);
  const pending = (list: ScheduledFlight[], late: number, ahead: number) => list.filter((f) => !isDone(f) && !isOff(f) && timeOf(f) > nowSeconds - late && timeOf(f) < nowSeconds + ahead);

  return {
    landed: closest(done(arrivals)),
    due: closest(pending(arrivals, LATE_ARRIVAL, AHEAD_ARRIVAL)),
    departed: closest(done(departures)),
    next: closest(pending(departures, LATE_DEPARTURE, AHEAD_DEPARTURE)),
    by: byCode.length ? "transponder code" : "call sign",
  };
}
