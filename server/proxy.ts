// Shared by the Cloudflare Pages Functions in functions/api. Each function proxies exactly one kind of request to one
// upstream, so the site is not an open proxy, and caches the answer at Cloudflare's edge so many visitors share one upstream
// request.

export async function proxy(url: string, cacheSeconds: number, headers: Record<string, string> = {}): Promise<Response> {
  const upstream = await fetch(url, {
    headers: { "User-Agent": "dca-replica (github.com/kimberlymcm/dca-replica)", ...headers },
    cf: { cacheTtl: cacheSeconds, cacheEverything: true },
  });
  if (!upstream.ok) {
    // Say what the upstream returned, so a failure can be told apart from our own bugs.
    const detail = (await upstream.text()).replace(/\s+/g, " ").slice(0, 200);
    return new Response(`upstream ${upstream.status}: ${detail}`, { status: 502 });
  }
  return new Response(upstream.body, {
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
      "Cache-Control": `public, max-age=${Math.min(cacheSeconds, 5)}, s-maxage=${cacheSeconds}`,
    },
  });
}

export const notFound = () => new Response("not found", { status: 404 });
