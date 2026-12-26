import { HttpError, getToken, loadFlights } from "../../server/opensky";
import type { Flights } from "../../server/flights-types";

interface Env {
  /** An OpenSky API client (Account page on opensky-network.org). Without them this answers 503 and the site falls back to the schedule. */
  OPENSKY_CLIENT_ID?: string;
  OPENSKY_CLIENT_SECRET?: string;
}

// Recorded flights change slowly and cost OpenSky credits (a free account has 4,000 a day; each of the two calls here costs 30),
// so everything is shared: one refresh every 30 minutes, whatever the number of visitors. If a refresh fails it is not retried for
// 10 minutes, and the last good answer is served for up to 6 hours.
const FRESH_SECONDS = 30 * 60;
const STALE_SECONDS = 6 * 60 * 60;
const BACKOFF_SECONDS = 10 * 60;
const TOKEN_SECONDS = 25 * 60;

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=60", ...extra } });

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (!env.OPENSKY_CLIENT_ID || !env.OPENSKY_CLIENT_SECRET) return json({ error: "not configured" }, 503);

  const cache = caches.default;
  const origin = new URL(request.url).origin;
  const dataKey = new Request(`${origin}/__flights`);
  const backoffKey = new Request(`${origin}/__flights-backoff`);
  const tokenKey = new Request(`${origin}/__opensky-token`);
  const now = Math.floor(Date.now() / 1000);

  const cached = await cache.match(dataKey);
  const cachedFlights = cached ? ((await cached.clone().json()) as Flights) : null;
  const age = cachedFlights ? now - cachedFlights.generatedAt : Infinity;
  if (cachedFlights && age < FRESH_SECONDS) return json(cachedFlights);

  if (!(await cache.match(backoffKey))) {
    try {
      // A cached login if there is one; a 401 means it expired early, so log in again once.
      let token = (await (await cache.match(tokenKey))?.text()) ?? "";
      const attempt = async () => {
        if (!token) {
          token = await getToken({ clientId: env.OPENSKY_CLIENT_ID!, clientSecret: env.OPENSKY_CLIENT_SECRET! });
          waitUntil(cache.put(tokenKey, new Response(token, { headers: { "Cache-Control": `max-age=${TOKEN_SECONDS}` } })));
        }
        return loadFlights(token, now);
      };
      let flights: Flights;
      try {
        flights = await attempt();
      } catch (err) {
        if (!(err instanceof HttpError && err.status === 401)) throw err;
        token = "";
        flights = await attempt();
      }
      waitUntil(cache.put(dataKey, new Response(JSON.stringify(flights), { headers: { "Cache-Control": `max-age=${STALE_SECONDS}` } })));
      return json(flights);
    } catch (err) {
      console.warn(`flights refresh failed: ${err}`);
      waitUntil(cache.put(backoffKey, new Response("", { headers: { "Cache-Control": `max-age=${BACKOFF_SECONDS}` } })));
    }
  }

  // Refreshing failed or is paused: serve the last good answer if it is not too old.
  if (cachedFlights && age < STALE_SECONDS) return json(cachedFlights, 200, { "X-Stale": "true" });
  return json({ error: "flight records unavailable" }, 502);
};
