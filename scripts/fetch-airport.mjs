// Downloads DCA's aeroway features from OpenStreetMap (Overpass) and writes public/airport.geojson.
// Run with `npm run fetch-airport`. The site serves the saved file, so it never calls Overpass at runtime.
import { writeFile } from "node:fs/promises";

const BBOX = "38.835,-77.06,38.868,-77.025"; // south, west, north, east
const QUERY = `[out:json][timeout:60];way["aeroway"](${BBOX});out geom;`;
const MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const AREA_TYPES = new Set(["apron", "terminal", "hangar"]);

async function fetchOverpass() {
  for (const url of MIRRORS) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "User-Agent": "dca-replica/0.0.1 (github.com/kimberlymcm/dca-replica)", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data: QUERY }),
    });
    if (res.ok) return res.json();
    console.warn(`${url} -> ${res.status}`);
  }
  throw new Error("all Overpass mirrors failed");
}

const { elements } = await fetchOverpass();
const features = elements
  .filter((e) => e.type === "way" && e.geometry?.length > 1)
  .map((e) => {
    const coords = e.geometry.map((p) => [p.lon, p.lat]);
    const aeroway = e.tags.aeroway;
    const geometry = AREA_TYPES.has(aeroway)
      ? { type: "Polygon", coordinates: [coords] }
      : { type: "LineString", coordinates: coords };
    return { type: "Feature", id: e.id, properties: { aeroway, ref: e.tags.ref, name: e.tags.name }, geometry };
  });

await writeFile("public/airport.geojson", JSON.stringify({ type: "FeatureCollection", features }));
console.log(`wrote ${features.length} features`);
