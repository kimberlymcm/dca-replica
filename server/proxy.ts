// Shared by the Cloudflare Pages Functions in functions/api. Each function proxies exactly one kind of request to one
// upstream, so the site is not an open proxy.
//
// The upstreams are free community services that rate-limit by IP address, and Cloudflare's servers share addresses with
// many other apps, so a 429 is routine. The answer is therefore cached at the edge so all visitors share one upstream request,
// the last good answer is served when the upstream refuses, and after a failure the upstream is left alone for a while.

interface Context {
  request: Request;
  waitUntil(promise: Promise<unknown>): void;
}

interface Options {
  /** Serve from cache without asking the upstream while the cached answer is younger than this. */
  freshSeconds: number;
  /** Keep serving the last good answer, marked stale, for this long when the upstream fails. */
  staleSeconds: number;
  /** After a failed request, do not ask the upstream again for this long. */
  backoffSeconds: number;
  /** How long the visitor's browser may reuse the answer; 0 for data that must be fresh every poll. */
  browserSeconds?: number;
  headers?: Record<string, string>;
}

const FETCHED_AT = "x-fetched-at";

/** The answer, with how old its data is so the app can allow for that (aircraft keep moving while the data ages). */
function answer(body: BodyInit | null, contentType: string, ageSeconds: number, browserSeconds: number): Response {
  return new Response(body, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": `public, max-age=${browserSeconds}`,
      "X-Data-Age": ageSeconds.toFixed(1),
    },
  });
}

export async function cachedProxy(ctx: Context, url: string, o: Options): Promise<Response> {
  const cache = caches.default;
  const browserSeconds = o.browserSeconds ?? 3;
  // Keyed by the upstream address, on this site's own origin (the Cache API needs a URL that belongs to the site).
  const origin = new URL(ctx.request.url).origin;
  const key = new Request(`${origin}/__upstream/${encodeURIComponent(url)}`);
  const backoffKey = new Request(`${origin}/__backoff/${encodeURIComponent(url)}`);

  const cached = await cache.match(key);
  const ageOf = (r: Response) => (Date.now() - Number(r.headers.get(FETCHED_AT))) / 1000;
  if (cached && ageOf(cached) < o.freshSeconds) {
    return answer(cached.body, cached.headers.get("Content-Type") ?? "application/json", ageOf(cached), browserSeconds);
  }

  if (!(await cache.match(backoffKey))) {
    try {
      const upstream = await fetch(url, { headers: { "User-Agent": "dca-replica (github.com/kimberlymcm/dca-replica)", ...o.headers } });
      if (upstream.ok) {
        const body = await upstream.text();
        const contentType = upstream.headers.get("Content-Type") ?? "application/json";
        ctx.waitUntil(
          cache.put(key, new Response(body, { headers: { "Content-Type": contentType, [FETCHED_AT]: String(Date.now()), "Cache-Control": `max-age=${o.staleSeconds}` } })),
        );
        return answer(body, contentType, 0, browserSeconds);
      }
      console.warn(`upstream ${upstream.status} for ${url}`);
    } catch (err) {
      console.warn(`upstream error for ${url}: ${err}`);
    }
    ctx.waitUntil(cache.put(backoffKey, new Response("", { headers: { "Cache-Control": `max-age=${o.backoffSeconds}` } })));
  }

  // The upstream refused or is backing off: serve the last good answer if there is one.
  if (cached) return answer(cached.body, cached.headers.get("Content-Type") ?? "application/json", ageOf(cached), browserSeconds);
  return new Response("upstream unavailable", { status: 502 });
}

export const notFound = () => new Response("not found", { status: 404 });
