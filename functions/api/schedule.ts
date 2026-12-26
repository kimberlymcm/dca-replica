import { fetchBoard } from "../../server/aerodatabox";
import type { Schedule } from "../../server/schedule-types";

interface Env {
  /** An AeroDataBox key from RapidAPI. Without it this answers 503 and the site falls back to the free route database. */
  AERODATABOX_KEY?: string;
  /** Optional: how often to refresh, in minutes (default 240). */
  SCHEDULE_REFRESH_MINUTES?: string;
  /** Optional Workers KV namespace. With it the board is shared by every Cloudflare location; without it each location refreshes on its own. */
  SCHEDULE_KV?: KVNamespace;
}

// A call costs 2 of the free plan's 400 units a month, so the board is shared by all visitors and refreshed only now and then: every 4
// hours by default (6 calls a day, about 360 units a month). Route labels hardly change in a day; only times slip. If a refresh fails it
// is not retried for 15 minutes, and the last good board is served for up to 24 hours.
const DEFAULT_REFRESH_MINUTES = 240;
const STALE_SECONDS = 24 * 60 * 60;
const BACKOFF_SECONDS = 15 * 60;
/** Each refresh fetches 4 hours back (to catch recent arrivals) and 8 ahead (the next flights): 12 hours, the most one call allows. */
const HOURS_BACK = 4;
const HOURS_AHEAD = 8;

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300", ...extra } });

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!env.AERODATABOX_KEY) return json({ error: "not configured" }, 503);

  const now = Math.floor(Date.now() / 1000);
  const refreshSeconds = (Number(env.SCHEDULE_REFRESH_MINUTES) || DEFAULT_REFRESH_MINUTES) * 60;
  const cache = caches.default;
  const origin = new URL(request.url).origin;
  const dataKey = new Request(`${origin}/__schedule`);
  const backoffKey = new Request(`${origin}/__schedule-backoff`);

  // The stored board: in KV if there is a namespace (global), else this location's cache.
  const readStored = async (): Promise<Schedule | null> => {
    if (env.SCHEDULE_KV) return (await env.SCHEDULE_KV.get<Schedule>("schedule", "json")) ?? null;
    const hit = await cache.match(dataKey);
    return hit ? ((await hit.json()) as Schedule) : null;
  };
  const store = (s: Schedule) =>
    env.SCHEDULE_KV
      ? env.SCHEDULE_KV.put("schedule", JSON.stringify(s), { expirationTtl: STALE_SECONDS })
      : cache.put(dataKey, new Response(JSON.stringify(s), { headers: { "Cache-Control": `max-age=${STALE_SECONDS}` } }));
  const paused = async () => (env.SCHEDULE_KV ? !!(await env.SCHEDULE_KV.get("backoff")) : !!(await cache.match(backoffKey)));
  const pause = () =>
    env.SCHEDULE_KV
      ? env.SCHEDULE_KV.put("backoff", "1", { expirationTtl: BACKOFF_SECONDS })
      : cache.put(backoffKey, new Response("", { headers: { "Cache-Control": `max-age=${BACKOFF_SECONDS}` } }));

  const stored = await readStored();
  const age = stored ? now - stored.generatedAt : Infinity;
  if (stored && age < refreshSeconds) return json(stored);

  if (!(await paused())) {
    try {
      const { schedule, unitsRemaining } = await fetchBoard(env.AERODATABOX_KEY, now, HOURS_BACK, HOURS_AHEAD);
      console.log(`schedule refreshed: ${schedule.flights.length} flights, ${unitsRemaining ?? "?"} API units left this month`);
      waitUntil(store(schedule));
      return json(schedule);
    } catch (err) {
      console.warn(`schedule refresh failed: ${err}`);
      waitUntil(pause());
    }
  }

  if (stored && age < STALE_SECONDS) return json(stored, 200, { "X-Stale": "true" });
  return json({ error: "schedule unavailable" }, 502);
};
