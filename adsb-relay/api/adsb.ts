// A tiny relay for the aircraft feed, meant to run on Vercel. adsb.lol throttles the network addresses Cloudflare's servers share, so the
// site's Cloudflare function asks this relay (which goes out from a different address) instead of calling adsb.lol itself.
//
// GET /api/adsb?lat=<lat>&lon=<lon>&dist=<nm>, with the header `x-relay-key` set to the shared secret (RELAY_KEY).
// It only answers for the area around DCA, so it cannot be used to scan the world.

export function GET(request: Request): Promise<Response> {
  return handle(request);
}

async function handle(request: Request): Promise<Response> {
  const key = process.env.RELAY_KEY;
  if (!key || request.headers.get("x-relay-key") !== key) return new Response("forbidden", { status: 403 });

  const url = new URL(request.url);
  const lat = Number(url.searchParams.get("lat"));
  const lon = Number(url.searchParams.get("lon"));
  const dist = Number(url.searchParams.get("dist"));
  if (![lat, lon, dist].every(Number.isFinite) || Math.abs(lat - 38.85) > 1 || Math.abs(lon + 77.04) > 1 || dist < 1 || dist > 25) {
    return new Response("not found", { status: 404 });
  }

  const upstream = await fetch(`https://api.adsb.lol/v2/point/${lat}/${lon}/${Math.round(dist)}`, {
    headers: { "User-Agent": "dca-replica (github.com/kimberlymcm/dca-replica)" },
  });
  if (!upstream.ok) return new Response(`upstream ${upstream.status}`, { status: 502 });
  return new Response(upstream.body, {
    headers: {
      "Content-Type": upstream.headers.get("Content-Type") ?? "application/json",
      // Vercel's edge keeps the answer a few seconds, so many requests share one call to adsb.lol.
      "Cache-Control": "public, s-maxage=4, stale-while-revalidate=60",
    },
  });
}
