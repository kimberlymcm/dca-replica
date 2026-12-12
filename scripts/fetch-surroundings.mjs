// Downloads the land around DCA (water, grass, roads, rail, buildings, airport boundary) from OpenStreetMap
// and writes public/surroundings.geojson, which the illustrated map style draws. Run with `npm run fetch-surroundings`.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

// Two areas (south, west, north, east). Land, water and main roads cover the wide one, so the cloud around the airport can
// sit far out without the edge of the data showing. The small one adds the detail that makes the file heavy: buildings,
// side streets and service roads.
const WIDE = "38.795,-77.105,38.905,-76.975";
const BBOX = "38.826,-77.070,38.876,-77.015";
// One Overpass request per kind of feature: a single request for the whole area is too heavy for the public servers.
const PARTS = [
  `way["natural"~"^(water|wetland|wood|scrub|grassland|beach)$"](${WIDE});relation["natural"~"^(water|wetland|wood|scrub|grassland)$"](${WIDE});way["waterway"="riverbank"](${WIDE});relation["waterway"="riverbank"](${WIDE});`,
  `way["landuse"~"^(grass|meadow|forest|recreation_ground|cemetery|residential|commercial|industrial|retail|railway)$"](${WIDE});way["leisure"~"^(park|golf_course|pitch|garden|marina)$"](${WIDE});`,
  `way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link)$"](${WIDE});way["railway"~"^(rail|subway|light_rail)$"](${WIDE});`,
  `way["highway"~"^(residential|unclassified|service)$"](${BBOX});`,
  `way["aeroway"="aerodrome"](${BBOX});relation["aeroway"="aerodrome"](${BBOX});`,
  `way["building"](${BBOX});`,
];
const query = (body) => `[out:json][timeout:120];(${body});out geom;`;
const MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

async function fetchOverpass(QUERY) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    for (const url of MIRRORS) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "User-Agent": "dca-replica/0.0.1 (github.com/kimberlymcm/dca-replica)", "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ data: QUERY }),
        });
        const text = await res.text();
        // Overpass reports some failures as a 200 with an XML error page, so check that the body really is JSON.
        if (res.ok && text.trimStart().startsWith("{")) return JSON.parse(text);
        console.warn(`${url} -> ${res.status} (attempt ${attempt})`);
      } catch (err) {
        console.warn(`${url} -> ${err.message} (attempt ${attempt})`);
      }
    }
    await new Promise((r) => setTimeout(r, 5000 * attempt));
  }
  throw new Error("Overpass failed after retries");
}

// --- OSM JSON (with `out geom`) -> GeoJSON ---------------------------------------------------------------------

const same = (a, b) => a[0] === b[0] && a[1] === b[1];

/** Join a relation's member ways end to end into closed rings. */
function joinRings(ways) {
  const pending = ways.filter((w) => w.length > 1).map((w) => [...w]);
  const rings = [];
  while (pending.length) {
    const ring = pending.pop();
    let grew = true;
    while (grew && !same(ring[0], ring[ring.length - 1])) {
      grew = false;
      for (let i = 0; i < pending.length; i++) {
        const w = pending[i];
        const end = ring[ring.length - 1];
        if (same(w[0], end)) ring.push(...w.slice(1));
        else if (same(w[w.length - 1], end)) ring.push(...[...w].reverse().slice(1));
        else continue;
        pending.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (ring.length > 3 && same(ring[0], ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}

function inside([x, y], ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function toFeatures(elements) {
  const out = [];
  for (const e of elements) {
    const props = e.tags ?? {};
    if (e.type === "way" && e.geometry?.length > 1) {
      const coords = e.geometry.map((p) => [p.lon, p.lat]);
      const closed = coords.length > 3 && same(coords[0], coords[coords.length - 1]);
      // Roads, rails and waterways stay lines even if they loop; everything else that closes is an area.
      const isLine = props.highway || props.railway || (props.waterway && props.waterway !== "riverbank");
      out.push({ type: "Feature", properties: props, geometry: closed && !isLine ? { type: "Polygon", coordinates: [coords] } : { type: "LineString", coordinates: coords } });
    } else if (e.type === "relation") {
      const members = e.members.filter((m) => m.type === "way" && m.geometry);
      const toCoords = (m) => m.geometry.map((p) => [p.lon, p.lat]);
      const outers = joinRings(members.filter((m) => m.role !== "inner").map(toCoords));
      const inners = joinRings(members.filter((m) => m.role === "inner").map(toCoords));
      const polys = outers.map((o) => [o, ...inners.filter((i) => inside(i[0], o))]);
      if (polys.length) out.push({ type: "Feature", properties: props, geometry: { type: "MultiPolygon", coordinates: polys.map((p) => [...p]) } });
    }
  }
  return out;
}

const KEEP = ["natural", "waterway", "landuse", "leisure", "highway", "railway", "building", "aeroway", "bridge", "tunnel", "layer", "height", "building:levels", "name"];
const elements = new Map();
// Each finished part is cached on disk, so a rerun after a failure only fetches what is still missing.
await mkdir(".cache/overpass", { recursive: true });
for (const part of PARTS) {
  const file = `.cache/overpass/${createHash("sha1").update(query(part)).digest("hex").slice(0, 12)}.json`;
  let got;
  try {
    got = JSON.parse(await readFile(file, "utf8"));
  } catch {
    got = (await fetchOverpass(query(part))).elements;
    await writeFile(file, JSON.stringify(got));
  }
  for (const e of got) elements.set(`${e.type}/${e.id}`, e);
  console.log(`  ${got.length} elements`);
}
const geojson = { features: toFeatures([...elements.values()]) };
for (const f of geojson.features) {
  f.properties = Object.fromEntries(Object.entries(f.properties ?? {}).filter(([k]) => KEEP.includes(k)));
}
// Six decimal places is about 10 cm, far finer than the map can show, and shrinks the file a lot.
const text = JSON.stringify({ type: "FeatureCollection", features: geojson.features }, (key, value) => (typeof value === "number" && !Number.isInteger(value) ? Math.round(value * 1e6) / 1e6 : value));
await writeFile("public/surroundings.geojson", text);

const counts = {};
for (const f of geojson.features) {
  const p = f.properties;
  const k = p.building ? "building" : p.highway ? "highway" : p.railway ? "railway" : p.natural ?? p.waterway ?? p.landuse ?? p.leisure ?? p.aeroway ?? "other";
  counts[k] = (counts[k] ?? 0) + 1;
}
console.log(`wrote ${geojson.features.length} features, ${(text.length / 1e6).toFixed(1)} MB`, counts);
