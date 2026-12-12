import maplibregl, { type RasterSourceSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { DCA, METRO_POLL_MS, LABEL_MIN_ZOOM, PLANE_MIN_PX, PLANE_SIZE_M, POLL_MS, WEATHER_POLL_MS, WEATHER_RETRY_MS } from "./airport";
import { DCA_STATION, LINE_NAME, fetchArrivals } from "./metro";
import { addAirportLayers } from "./airport-layers";
import { addFog } from "./fog";
import { layoutLabels, type LabelInput } from "./labels";
import { skyFilter, sunElevation } from "./sky";
import { PALETTE, addToonLayers } from "./toon-style";
import { aircraftSvg } from "./aircraft-art";
import { brandFor } from "./airlines";
import { advance, loadNetwork, pointAt, snapToNetwork, type Snap } from "./network";
import { describeStatus, lookupRoute } from "./details";
import { fetchPlanes, type Plane } from "./planes";
import { describeWeather, fetchWeather } from "./weather";

// Optional ?lat=&lon=&zoom= to open the map somewhere specific.
const view = new URLSearchParams(location.search);
const num = (key: string, fallback: number) => (Number.isFinite(parseFloat(view.get(key) ?? "")) ? parseFloat(view.get(key)!) : fallback);

// ?style=toon (default) is the illustrated map; satellite (Esri imagery) and map (OpenStreetMap's tile server) are for local
// development only, since both have usage terms that do not suit a public site.
const styleName = import.meta.env.DEV ? (view.get("style") ?? "toon") : "toon";
const satellite = styleName === "satellite";
const toon = styleName === "toon";
document.getElementById("imagery-credit")!.hidden = !satellite;

const SATELLITE_SOURCE: RasterSourceSpecification = {
  type: "raster",
  tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
  tileSize: 256,
  // Imagery runs to zoom 19 here; beyond that MapLibre scales up the last level.
  maxzoom: 19,
  attribution: "Imagery © Esri, Maxar, Earthstar Geographics",
};

const STREET_SOURCE: RasterSourceSpecification = {
  type: "raster",
  tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
  tileSize: 256,
  // tile.openstreetmap.org has no tiles past zoom 19; beyond that MapLibre scales up the last level.
  maxzoom: 19,
  attribution: "© OpenStreetMap contributors",
};

const map = new maplibregl.Map({
  container: "map",
  // Opens on the terminal and runways, tilted and close enough that the flight-number labels show straight away.
  center: [num("lon", -77.0405), num("lat", 38.8525)],
  zoom: num("zoom", 15.2),
  pitch: num("pitch", 55),
  maxPitch: 70,
  style: {
    version: 8,
    ...(toon
      ? { sources: {}, layers: [{ id: "base", type: "background" as const, paint: { "background-color": PALETTE.land } }] }
      : { sources: { base: satellite ? SATELLITE_SOURCE : STREET_SOURCE }, layers: [{ id: "base", type: "raster" as const, source: "base" }] }),
  },
});

// Scale plane icons to true size: metres per pixel at DCA's latitude (MapLibre uses 512 px tiles).
let metresPerPx = 1;
let planePx = PLANE_MIN_PX;
function sizePlanes() {
  metresPerPx = (78271.517 * Math.cos((DCA.lat * Math.PI) / 180)) / 2 ** map.getZoom();
  const px = Math.max(PLANE_MIN_PX, PLANE_SIZE_M / metresPerPx);
  planePx = px;
  map.getContainer().style.setProperty("--plane-size", `${px.toFixed(1)}px`);
  // Flight labels only once zoomed in far enough that they do not pile up on each other.
  map.getContainer().classList.toggle("labels-on", map.getZoom() >= LABEL_MIN_ZOOM);
}
map.on("zoom", sizePlanes);
map.on("load", sizePlanes);

interface Tracked {
  marker: maplibregl.Marker;
  /** Flight-number label, a separate marker so it stays upright and readable when the map is tilted. */
  tag: maplibregl.Marker;
  /** The latest report for this aircraft, for the details panel. */
  info: Plane;
  /** The plane image inside the marker; rotated by hand so the flight label beside it stays upright. */
  icon: HTMLElement;
  // Last reported fix and when it arrived.
  lat: number;
  lon: number;
  track: number;
  hasTrack: boolean;
  gs: number;
  onGround: boolean;
  t: number;
  /** Last raw reported position, to work out heading from movement when the feed gives none. */
  rawLat: number;
  rawLon: number;
  /** False for a moving aircraft whose direction is still a guess; it holds still until the next fix settles it. */
  headingKnown: boolean;
  /** Set when the aircraft is on the ground and close enough to a runway or taxiway to follow it. */
  snap: Snap | null;
  // Gap between where the marker was drawn and the new fix; decays to zero so updates glide instead of snapping.
  offLat: number;
  offLon: number;
  /** How long the current glide takes: longer when the aircraft has just taken off or touched down. */
  glideMs: number;
  /** The shadow on the ground, which stays put while the plane body rises above it. */
  shadow: HTMLElement;
  shadowIcon: HTMLElement;
  /** Altitude (metres) and climb rate (metres/second) at the last fix. */
  altM: number;
  climbMps: number;
  /** Altitude as drawn, eased towards where the climb rate says it should be. */
  shownAltM: number;
  lastDrawn: number;
  /** The flight-number label, its size once measured, and which spot around the plane it currently takes (-1: hidden). */
  label: HTMLElement;
  labelW: number;
  labelH: number;
  labelSlot: number;
  /** How far the plane body is drawn above its ground position on screen (px). */
  liftPx: number;
}

// ?debug=1 draws each aircraft's raw reported position as a blue dot, to compare against where it is drawn.
const debug = view.has("debug");
const rawDots = new Map<string, maplibregl.Marker>();

function showRaw(p: Plane) {
  if (!debug) return;
  let dot = rawDots.get(p.hex);
  if (!dot) {
    const el = document.createElement("div");
    el.className = "raw-dot";
    dot = new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map);
    rawDots.set(p.hex, dot);
  }
  dot.setLngLat([p.lon, p.lat]);
}

/** The aircraft data counts as delayed once it is older than this. */
const STALE_FEED_MS = 30_000;
const GLIDE_MS = 1200;
/** A longer glide when an aircraft changes between flying and the ground, so it does not hop onto the runway. */
const TRANSITION_GLIDE_MS = 3000;
/** Altitude is drawn to scale (a plane at 1,000 ft rises that far above its shadow), eased over this long between updates. */
const ALTITUDE_EASE_MS = 600;
const FT_TO_M = 0.3048;
/** How far a plane's shadow trails it across the ground, as a fraction of its altitude, and the most it trails (in plane lengths). */
const SHADOW_OFFSET = 0.45;
const MAX_SHADOW_TRAIL = 2;
/** Shadows fade out with altitude and are gone by this height (about 1,500 ft); a high plane's shadow would otherwise land far from it. */
const SHADOW_FADE_M = 450;
/** The most a plane is drawn lifted, in pixels; anything higher is far off the screen anyway. */
const MAX_UP_PX = 4000;
const NM_PER_DEG_LAT = 60;
const KT_TO_MPS = 0.514444;
/** Least movement between fixes, in metres, that is trusted to give a heading. */
const MIN_MOVE_M = 3;
/** Below this ground speed an aircraft counts as parked, and its reported heading may be stale. */
const MOVING_KT = 2;
const tracked = new Map<string, Tracked>();
const count = document.getElementById("count")!;

// Where the aircraft should be `now`, and which way it faces: along its taxiway if snapped,
// otherwise dead-reckoned from the last fix along its track at its ground speed.
function predict(p: Tracked, now: number): [number, number, number] {
  const dt = now - p.t;
  if (p.snap) {
    const moving = p.gs >= MOVING_KT;
    const to = moving && p.headingKnown ? advance(p.snap, p.gs * KT_TO_MPS * (dt / 1000)) : p.snap;
    const at = pointAt(to.line, to.s, to.dir);
    return [at.lat, at.lon, moving || !p.hasTrack ? at.bearing : p.track];
  }
  const nm = (p.gs * dt) / 3_600_000;
  const rad = (p.track * Math.PI) / 180;
  const lat = p.lat + (nm * Math.cos(rad)) / NM_PER_DEG_LAT;
  const lon = p.lon + (nm * Math.sin(rad)) / (NM_PER_DEG_LAT * Math.cos((p.lat * Math.PI) / 180));
  return [lat, lon, p.track];
}

function place(p: Tracked, now: number) {
  const [lat, lon, rotation] = predict(p, now);
  const k = Math.max(0, 1 - (now - p.t) / p.glideMs);
  const at: [number, number] = [lon + p.offLon * k, lat + p.offLat * k];
  p.marker.setLngLat(at);
  p.tag.setLngLat(at);

  // Altitude eases towards where the climb rate says the plane is now (0 on the ground).
  const target = Math.max(0, p.altM + p.climbMps * ((now - p.t) / 1000));
  p.shownAltM += (target - p.shownAltM) * (1 - Math.exp(-(now - p.lastDrawn) / ALTITUDE_EASE_MS));
  p.lastDrawn = now;

  // The body rises straight up the screen. The marker lies in the tilted map's own plane, where "up" is translateZ,
  // which projects to altitude * sin(pitch) pixels. The shadow stays on the ground, trailing away as the plane climbs.
  const upPx = Math.min(MAX_UP_PX, p.shownAltM / metresPerPx);
  p.icon.style.transform = `translateZ(${upPx.toFixed(1)}px) rotate(${rotation.toFixed(1)}deg)`;
  const trail = Math.min(upPx * SHADOW_OFFSET, MAX_SHADOW_TRAIL * planePx).toFixed(1);
  p.shadow.style.transform = `translate(${trail}px, ${trail}px)`;
  p.shadow.style.opacity = Math.max(0, 1 - p.shownAltM / SHADOW_FADE_M).toFixed(2);
  p.shadowIcon.style.transform = `rotate(${rotation.toFixed(1)}deg)`;
  // The flight label rides above the plane.
  p.liftPx = upPx * Math.sin((map.getPitch() * Math.PI) / 180);
  p.tag.getElement().style.setProperty("--lift", `${p.liftPx.toFixed(1)}px`);
}

const altitudeM = (p: Plane) => (p.onGround ? 0 : (p.altFt ?? 0) * FT_TO_M);
const climbMps = (p: Plane) => (p.onGround ? 0 : (p.vRate * FT_TO_M) / 60);

function render(planes: Plane[], ageMs: number) {
  // The moment these positions were true, which is earlier than now if the proxy served a cached answer.
  const now = performance.now() - ageMs;
  const seen = new Set<string>();
  for (const p of planes) {
    seen.add(p.hex);
    showRaw(p);
    const existing = tracked.get(p.hex);
    const moving = p.gs >= MOVING_KT;
    // Heading from the feed, or failing that from how far the aircraft moved since the last fix.
    let heading: number | null = p.hasTrack ? p.track : null;
    if (heading === null && moving && existing) {
      const dx = (p.lon - existing.rawLon) * 111_320 * Math.cos((p.lat * Math.PI) / 180);
      const dy = (p.lat - existing.rawLat) * 110_950;
      if (Math.hypot(dx, dy) >= MIN_MOVE_M) heading = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
    }
    const headingKnown = heading !== null || !moving;
    const snap = p.onGround ? snapToNetwork(p.lat, p.lon, heading, !moving) : null;
    // The fix is the snapped point when there is one, so the marker sits on the pavement.
    const anchor = snap ? pointAt(snap.line, snap.s, snap.dir) : p;
    if (!existing) {
      const el = document.createElement("div");
      el.className = "plane";
      const icon = document.createElement("div");
      icon.className = "plane-icon";
      icon.innerHTML = aircraftSvg(p.flight);
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        select(p.hex);
      });
      // A black silhouette on the ground under the plane; the body above it is lifted by its altitude.
      const shadow = document.createElement("div");
      shadow.className = "plane-shadow";
      const shadowIcon = document.createElement("div");
      shadowIcon.className = "plane-shadow-icon";
      shadowIcon.innerHTML = aircraftSvg(p.flight);
      shadow.append(shadowIcon);
      el.title = p.flight || p.hex.toUpperCase();
      el.append(shadow, icon);
      // The plane lies flat on the map when tilted; its label does not.
      const marker = new maplibregl.Marker({ element: el, pitchAlignment: "map", rotationAlignment: "map" })
        .setLngLat([anchor.lon, anchor.lat])
        .addTo(map);
      const label = document.createElement("div");
      label.className = "plane-label";
      label.textContent = p.flight || p.hex.toUpperCase();
      const tagEl = document.createElement("div");
      tagEl.className = "plane-tag";
      tagEl.append(label);
      const tag = new maplibregl.Marker({ element: tagEl }).setLngLat([anchor.lon, anchor.lat]).addTo(map);
      tracked.set(p.hex, {
        marker, tag, icon, shadow, shadowIcon, info: p, ...p,
        rawLat: p.lat, rawLon: p.lon, headingKnown, snap, t: now, offLat: 0, offLon: 0, glideMs: GLIDE_MS,
        altM: altitudeM(p), climbMps: climbMps(p), shownAltM: altitudeM(p), lastDrawn: performance.now(),
        label, labelW: 0, labelH: 0, labelSlot: 0, liftPx: 0,
      });
      continue;
    }
    // Where the marker is drawn right now, so the glide starts from there.
    const shown = existing.marker.getLngLat();
    existing.lat = anchor.lat;
    existing.lon = anchor.lon;
    existing.info = p;
    existing.track = heading ?? p.track;
    existing.rawLat = p.lat;
    existing.rawLon = p.lon;
    existing.headingKnown = headingKnown;
    existing.hasTrack = p.hasTrack;
    existing.gs = p.gs;
    existing.glideMs = existing.onGround !== p.onGround ? TRANSITION_GLIDE_MS : GLIDE_MS;
    existing.onGround = p.onGround;
    existing.altM = altitudeM(p);
    existing.climbMps = climbMps(p);
    existing.snap = snap;
    existing.t = now;
    existing.offLat = shown.lat - anchor.lat;
    existing.offLon = shown.lng - anchor.lon;
  }
  for (const [hex, p] of tracked) {
    if (!seen.has(hex)) {
      p.marker.remove();
      p.tag.remove();
      rawDots.get(hex)?.remove();
      rawDots.delete(hex);
      tracked.delete(hex);
    }
  }
  count.textContent = `· ${planes.length} aircraft${ageMs > STALE_FEED_MS ? " (feed delayed)" : ""}`;
  if (selected) {
    if (tracked.has(selected)) renderDetail();
    else select(null);
  }
}

// --- Details panel -----------------------------------------------------------------------------------------------------

const detail = document.getElementById("detail")!;
const detailTitle = document.getElementById("detail-title")!;
const detailBody = document.getElementById("detail-body")!;
let selected: string | null = null;

function distanceFromAirport(p: Plane): number {
  return Math.hypot((p.lon - DCA.lon) * 111_320 * Math.cos((DCA.lat * Math.PI) / 180), (p.lat - DCA.lat) * 110_950);
}

type RouteInfo = Awaited<ReturnType<typeof lookupRoute>>;
let selectedRoute: RouteInfo | undefined;

function select(hex: string | null) {
  if (selected) tracked.get(selected)?.marker.getElement().classList.remove("selected");
  selected = hex && tracked.has(hex) ? hex : null;
  selectedRoute = undefined;
  detail.hidden = !selected;
  if (!selected) return;
  tracked.get(selected)!.marker.getElement().classList.add("selected");
  renderDetail();
  const chosen = selected;
  lookupRoute(tracked.get(chosen)!.info.flight).then((route) => {
    if (selected !== chosen) return;
    selectedRoute = route;
    renderDetail();
  });
}

function renderDetail() {
  const t = selected ? tracked.get(selected) : undefined;
  if (!t) return;
  const p = t.info;
  // A regional carrier that flies for one airline is shown under that brand, with the actual operator named below.
  const operator = selectedRoute?.airline || p.operator;
  const brand = brandFor(p.flight);
  detailTitle.textContent = [p.flight || p.hex.toUpperCase(), brand ?? operator].filter(Boolean).join(" · ");

  const lines = [
    [p.typeName || p.type, p.reg].filter(Boolean).join(" · "),
    brand && operator ? `Operated by ${operator}` : "",
    describeStatus(p, distanceFromAirport(p)),
  ];
  if (selectedRoute) lines.push(`${selectedRoute.origin} → ${selectedRoute.destination}`);
  detailBody.replaceChildren(
    ...lines
      .filter(Boolean)
      .map((text) => Object.assign(document.createElement("div"), { className: "row", textContent: text })),
  );
  if (selectedRoute) {
    detailBody.append(Object.assign(document.createElement("div"), { className: "note", textContent: "Route is looked up by flight number and can be out of date." }));
  }
}

document.getElementById("detail-close")!.addEventListener("click", () => select(null));
// MapLibre also reports a click on a plane as a map click, so only close when the click landed on bare map.
map.on("click", (e) => {
  if (!(e.originalEvent.target as HTMLElement).closest(".plane")) select(null);
});
window.addEventListener("keydown", (e) => e.key === "Escape" && select(null));

// Place the flight labels so they do not cover each other (see labels.ts).
function arrangeLabels() {
  if (!map.getContainer().classList.contains("labels-on")) return;
  const items: LabelInput[] = [];
  for (const [hex, p] of tracked) {
    if (!p.labelW) {
      p.labelW = p.label.offsetWidth;
      p.labelH = p.label.offsetHeight;
      if (!p.labelW) continue;
    }
    const { x, y } = map.project(p.marker.getLngLat());
    const rank = hex === selected ? 0 : !p.onGround ? 1 : p.gs >= MOVING_KT ? 2 : 3;
    items.push({ id: hex, x, y, liftPx: p.liftPx, w: p.labelW, h: p.labelH, rank, previous: p.labelSlot });
  }
  for (const [hex, spot] of layoutLabels(items, planePx)) {
    const p = tracked.get(hex)!;
    if (spot.slot === p.labelSlot) continue;
    p.labelSlot = spot.slot;
    p.label.style.setProperty("--lx", `${spot.dx.toFixed(1)}px`);
    p.label.style.setProperty("--ly", `${spot.dy.toFixed(1)}px`);
    p.label.classList.toggle("label-hidden", spot.slot < 0);
  }
}

function frame(now: number) {
  for (const p of tracked.values()) place(p, now);
  arrangeLabels();
  requestAnimationFrame(frame);
}

async function poll() {
  try {
    const feed = await fetchPlanes();
    render(feed.planes, feed.ageMs);
  } catch (err) {
    console.error(err);
    // Keep the planes where they are, flying on from their last known course, and say the feed is down.
    count.textContent = "· aircraft feed unavailable, retrying";
  }
}

const wx = document.getElementById("wx")!;

async function pollWeather() {
  try {
    const w = await fetchWeather();
    const t = describeWeather(w);
    wx.innerHTML =
      `${t.headline}<br>${t.wind}<br>${t.sky}<br>` +
      `<span class="cat cat-${t.category}">${t.categoryLabel}</span>`;
    wx.title = w.raw;
  } catch (err) {
    console.error(err);
    // Try again soon rather than leaving the panel empty until the next scheduled poll.
    setTimeout(pollWeather, WEATHER_RETRY_MS);
  }
}

const metro = document.getElementById("metro")!;

function minutes(min: string): string {
  if (min === "ARR") return "arriving";
  if (min === "BRD") return "boarding";
  return min === "1" ? "1 min" : `${min} min`;
}

async function pollMetro() {
  try {
    const arrivals = (await fetchArrivals()).slice(0, 4);
    metro.innerHTML = arrivals.length
      ? arrivals
          .map(
            (a) =>
              `<div class="row"><span class="dot dot-${a.line}"></span>${LINE_NAME[a.line]} to ${a.destination}` +
              `<span class="min">${minutes(a.min)}</span></div>`,
          )
          .join("")
      : "No trains listed right now";
  } catch (err) {
    console.error(err);
    // Try again soon rather than leaving the panel empty until the next scheduled poll.
    setTimeout(pollWeather, WEATHER_RETRY_MS);
  }
}

const stationEl = document.createElement("div");
stationEl.className = "station";
stationEl.title = "Reagan National Airport Metro station";
new maplibregl.Marker({ element: stationEl }).setLngLat([DCA_STATION.lon, DCA_STATION.lat]).addTo(map);

// Fog is on by default; ?fog=0 turns it off.
if (view.get("fog") !== "0") addFog(map);

// Tint the map for the time of day. ?time=HH:MM previews another time today.
function applySky() {
  const t = /^(\d{1,2}):(\d{2})$/.exec(view.get("time") ?? "");
  const now = new Date();
  if (t) now.setHours(Number(t[1]), Number(t[2]), 0, 0);
  const tint = skyFilter(sunElevation(now, DCA.lat, DCA.lon));
  map.getCanvas().style.filter = tint;
  // The cloud gets the same tint, so it darkens at night along with the ground.
  document.getElementById("fog")!.style.filter = `url(#cloud-edge) ${tint}`;
}
map.on("load", applySky);
setInterval(applySky, 60_000);

// Zoom buttons and a compass that also shows and resets the tilt.
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

map.on("error", (e) => console.error("[map]", e.error?.message ?? e));

map.on("load", () => {
  if (toon) addToonLayers(map);
  else if (!satellite) addAirportLayers(map);
  loadNetwork().catch((err) => console.error(err));
  pollMetro();
  setInterval(pollMetro, METRO_POLL_MS);
  pollWeather();
  setInterval(pollWeather, WEATHER_POLL_MS);
  poll();
  setInterval(poll, POLL_MS);
  requestAnimationFrame(frame);
});
