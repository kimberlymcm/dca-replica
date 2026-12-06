import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { DCA, POLL_MS } from "./airport";
import { fetchPlanes, type Plane } from "./planes";

const map = new maplibregl.Map({
  container: "map",
  center: [DCA.lon, DCA.lat],
  zoom: 12.5,
  style: {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        attribution: "© OpenStreetMap contributors",
      },
    },
    layers: [{ id: "osm", type: "raster", source: "osm" }],
  },
});

const PLANE_SVG =
  '<svg viewBox="0 0 24 24"><path d="M12 2l2 7 8 4v2l-8-2v5l2 2v1l-4-1-4 1v-1l2-2v-5l-8 2v-2l8-4z"/></svg>';

interface Tracked {
  marker: maplibregl.Marker;
  // Last reported fix and when it arrived.
  lat: number;
  lon: number;
  track: number;
  gs: number;
  t: number;
  // Gap between where the marker was drawn and the new fix; decays to zero so updates glide instead of snapping.
  offLat: number;
  offLon: number;
}

const GLIDE_MS = 1000;
const NM_PER_DEG_LAT = 60;
const tracked = new Map<string, Tracked>();
const count = document.getElementById("count")!;

// Dead-reckon from the last fix along its track at its ground speed.
function predict(p: Tracked, now: number): [number, number] {
  const nm = (p.gs * (now - p.t)) / 3_600_000;
  const rad = (p.track * Math.PI) / 180;
  const lat = p.lat + (nm * Math.cos(rad)) / NM_PER_DEG_LAT;
  const lon = p.lon + (nm * Math.sin(rad)) / (NM_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180));
  return [lat, lon];
}

function place(p: Tracked, now: number) {
  const [lat, lon] = predict(p, now);
  const k = Math.max(0, 1 - (now - p.t) / GLIDE_MS);
  p.marker.setLngLat([lon + p.offLon * k, lat + p.offLat * k]).setRotation(p.track);
}

function render(planes: Plane[]) {
  const now = performance.now();
  const seen = new Set<string>();
  for (const p of planes) {
    seen.add(p.hex);
    const existing = tracked.get(p.hex);
    if (!existing) {
      const el = document.createElement("div");
      el.className = "plane";
      el.innerHTML = PLANE_SVG;
      el.title = p.flight || p.hex;
      const marker = new maplibregl.Marker({ element: el, rotationAlignment: "map" })
        .setLngLat([p.lon, p.lat])
        .addTo(map);
      tracked.set(p.hex, { marker, ...p, t: now, offLat: 0, offLon: 0 });
      continue;
    }
    // Where the marker is drawn right now, so the glide starts from there.
    const shown = existing.marker.getLngLat();
    existing.lat = p.lat;
    existing.lon = p.lon;
    existing.track = p.track;
    existing.gs = p.gs;
    existing.t = now;
    existing.offLat = shown.lat - p.lat;
    existing.offLon = shown.lng - p.lon;
  }
  for (const [hex, p] of tracked) {
    if (!seen.has(hex)) {
      p.marker.remove();
      tracked.delete(hex);
    }
  }
  count.textContent = `· ${planes.length} aircraft`;
}

function frame(now: number) {
  for (const p of tracked.values()) place(p, now);
  requestAnimationFrame(frame);
}

async function poll() {
  try {
    render(await fetchPlanes());
  } catch (err) {
    console.error(err);
  }
}

map.on("load", () => {
  poll();
  setInterval(poll, POLL_MS);
  requestAnimationFrame(frame);
});
