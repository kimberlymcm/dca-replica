// Downloads the land around DCA (water, grass, roads, rail, buildings, airport boundary) from OpenStreetMap
// and writes public/surroundings.geojson, which the illustrated map style draws. Run with `npm run fetch-surroundings`.
import { writeFile } from "node:fs/promises";

const BBOX = "38.838,-77.058,38.866,-77.028"; // south, west, north, east
const QUERY = `[out:json][timeout:90];
(
  way["natural"~"^(water|wetland|wood|scrub|grassland|beach)$"](${BBOX});
  relation["natural"~"^(water|wetland|wood|scrub|grassland)$"](${BBOX});
  way["waterway"="riverbank"](${BBOX});
  relation["waterway"="riverbank"](${BBOX});
  way["landuse"~"^(grass|meadow|forest|recreation_ground|cemetery|residential|commercial|industrial|retail|railway)$"](${BBOX});
  way["leisure"~"^(park|golf_course|pitch|garden|marina)$"](${BBOX});
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|unclassified|service)$"](${BBOX});
  way["railway"~"^(rail|subway|light_rail)$"](${BBOX});
  way["building"](${BBOX});
  way["aeroway"="aerodrome"](${BBOX});
  relation["aeroway"="aerodrome"](${BBOX});
);
out geom;`;
const MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

async function fetchOverpass() {
  for (let attempt = 1; attempt <= 3; attempt++) {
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
const geojson = { features: toFeatures((await fetchOverpass()).elements) };
for (const f of geojson.features) {
  f.properties = Object.fromEntries(Object.entries(f.properties ?? {}).filter(([k]) => KEEP.includes(k)));
}
const text = JSON.stringify({ type: "FeatureCollection", features: geojson.features });
await writeFile("public/surroundings.geojson", text);

const counts = {};
for (const f of geojson.features) {
  const p = f.properties;
  const k = p.building ? "building" : p.highway ? "highway" : p.railway ? "railway" : p.natural ?? p.waterway ?? p.landuse ?? p.leisure ?? p.aeroway ?? "other";
  counts[k] = (counts[k] ?? 0) + 1;
}
console.log(`wrote ${geojson.features.length} features, ${(text.length / 1e6).toFixed(1)} MB`, counts);
