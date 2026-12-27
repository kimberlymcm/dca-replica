import maplibregl, { type RasterSourceSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { ATIS_POLL_MS, SCHEDULE_POLL_MS, DCA, METRO_POLL_MS, LABEL_MIN_ZOOM, PLANE_MIN_PX, POLL_MS, WEATHER_POLL_MS, WEATHER_RETRY_MS } from "./airport";
import { DCA_STATION, LINE_NAME, fetchArrivals } from "./metro";
import { addAirportLayers } from "./airport-layers";
import { layoutLabels, type LabelInput } from "./labels";
import { skyTint, sunElevation } from "./sky";
import { PALETTE, addToonLayers } from "./toon-style";
import { AircraftLayer } from "./aircraft-layer";
import { REFERENCE_LENGTH_M } from "./aircraft-model";
import { specFor } from "./aircraft-types";
import { brandFor, liveryFor, liveryKeyFor } from "./airlines";
import { advance, loadNetwork, pointAt, snapToNetwork, type Snap } from "./network";
import { describeRoute, describeStatus, lookupRoute } from "./details";
import { fetchSchedule, type Schedule } from "./schedule";
import { fetchPlanes, type Plane } from "./planes";
import { fetchAtis } from "./atis";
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
  center: [num("lon", -77.0408), num("lat", 38.8530)],
  zoom: num("zoom", 16.0),
  pitch: num("pitch", 55),
  maxPitch: 70,
  // Smooth the edges of everything drawn, the 3D aircraft most of all.
  canvasContextAttributes: { antialias: true },
  // The downloaded map covers about 11 km across, so do not let anyone zoom out far enough to see where it stops.
  minZoom: 13,
  // ...and nor far enough sideways to see past it: the area the map data covers (see scripts/fetch-surroundings.mjs).
  maxBounds: [[-77.105, 38.795], [-76.975, 38.905]],
  style: {
    version: 8,
    ...(toon
      ? { sources: {}, layers: [{ id: "base", type: "background" as const, paint: { "background-color": PALETTE.land } }] }
      : { sources: { base: satellite ? SATELLITE_SOURCE : STREET_SOURCE }, layers: [{ id: "base", type: "raster" as const, source: "base" }] }),
  },
});

// Aircraft are drawn at true size, but never smaller than PLANE_MIN_PX long on screen, so they stay visible when zoomed out.
// (Metres per pixel at DCA's latitude; MapLibre uses 512 px tiles.)
let metresPerPx = 1;
let planePx = PLANE_MIN_PX;
/** How much the 3D models are scaled up, to keep them at least PLANE_MIN_PX long. */
let sizeBoost = 1;
function sizePlanes() {
  metresPerPx = (78271.517 * Math.cos((DCA.lat * Math.PI) / 180)) / 2 ** map.getZoom();
  planePx = Math.max(PLANE_MIN_PX, REFERENCE_LENGTH_M / metresPerPx);
  sizeBoost = (planePx * metresPerPx) / REFERENCE_LENGTH_M;
  // Flight labels only once zoomed in far enough that they do not pile up on each other.
  document.getElementById("labels")!.classList.toggle("on", map.getZoom() >= LABEL_MIN_ZOOM);
}
map.on("zoom", sizePlanes);
map.on("load", sizePlanes);

interface Tracked {
  /** The latest report for this aircraft, for the details panel. */
  info: Plane;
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
  /** How long the current glide takes: longer when the aircraft has just taken off or touched down, and when it began. */
  glideMs: number;
  glideStart: number;
  /** Where the plane was last drawn, and which way it was facing, so the next update glides on from there. */
  drawLng: number;
  drawLat: number;
  shownHeading: number;
  /** Altitude (metres) and climb rate (metres/second) at the last fix. */
  altM: number;
  climbMps: number;
  /** Altitude as drawn, eased towards where the climb rate says it should be. */
  shownAltM: number;
  lastDrawn: number;
  /** The flight-number label, its size once measured, and which spot around the plane it currently takes (-1: hidden). */
  label: HTMLElement;
  /** The three navigation lights (left, right, tail), shown at night. */
  lightEls: HTMLElement[];
  labelW: number;
  labelH: number;
  labelSlot: number;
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
/** Positions reported as older than this are treated as this old, so a long-silent aircraft is not flown on for minutes. */
const MAX_POSITION_AGE_S = 60;
const GLIDE_MS = 1800;
/** A longer glide when an aircraft changes between flying and the ground, so it does not hop onto the runway. */
const TRANSITION_GLIDE_MS = 3000;
/** Altitude is drawn to scale, eased over this long between updates. */
const ALTITUDE_EASE_MS = 600;
const FT_TO_M = 0.3048;
/** How fast a plane may swing round, in degrees per second: briskly on the ground, gently in the air. */
const TURN_RATE_GROUND = 70;
const TURN_RATE_AIR = 25;
/** How far from a plane's centre its label sits, as a fraction of the plane's length on screen. */
const LABEL_REACH = 0.3;
const NM_PER_DEG_LAT = 60;
const KT_TO_MPS = 0.514444;
/** Least movement between fixes, in metres, that is trusted to give a heading. */
const MIN_MOVE_M = 3;
/** Below this ground speed an aircraft counts as parked, and its reported heading may be stale. */
const MOVING_KT = 2;
const tracked = new Map<string, Tracked>();
const count = document.getElementById("count")!;
const aircraftLayer = new AircraftLayer();
const labelsEl = document.getElementById("labels")!;
const ring = document.getElementById("select-ring")!;
const nightEl = document.getElementById("night")!;
const lightsEl = document.getElementById("lights")!;
/** The plane under the mouse, whose label is always shown. */
let hovered: string | null = null;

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

/** Turn from heading `from` towards `to` (degrees), by at most `maxStep`, the short way round. */
function turnToward(from: number, to: number, maxStep: number): number {
  const diff = ((to - from + 540) % 360) - 180;
  return (from + Math.max(-maxStep, Math.min(maxStep, diff)) + 360) % 360;
}

function place(p: Tracked, now: number) {
  const [lat, lon, target] = predict(p, now);
  // The gap between where the plane was drawn and where the new report puts it closes along a smooth curve, so the plane neither
  // lurches at the start of the correction nor at the end.
  const t = Math.max(0, Math.min(1, (now - p.glideStart) / p.glideMs));
  const k = 1 - t * t * (3 - 2 * t);
  p.drawLng = lon + p.offLon * k;
  p.drawLat = lat + p.offLat * k;

  const dt = Math.max(0, now - p.lastDrawn);
  p.lastDrawn = now;
  p.shownHeading = turnToward(p.shownHeading, target, ((p.onGround ? TURN_RATE_GROUND : TURN_RATE_AIR) * dt) / 1000);

  // Altitude eases towards where the climb rate says the plane is now (0 on the ground).
  const goal = Math.max(0, p.altM + p.climbMps * ((now - p.t) / 1000));
  p.shownAltM += (goal - p.shownAltM) * (1 - Math.exp(-dt / ALTITUDE_EASE_MS));

  // Nose up when climbing, down when descending: the flight path angle, plus a little for the wing's angle of attack.
  const pitch = p.onGround ? 0 : Math.max(-8, Math.min(14, (Math.atan2(p.climbMps, Math.max(1, p.gs * KT_TO_MPS)) * 180) / Math.PI + 2));
  // Gear down on the ground and on approach; up once climbing away.
  const gear = p.onGround || p.shownAltM < 25 || (p.shownAltM < 450 && p.climbMps < -1);
  aircraftLayer.update(p.info.hex, { lng: p.drawLng, lat: p.drawLat, altM: p.shownAltM, heading: p.shownHeading, pitch, scale: sizeBoost, gear });
}

const altitudeM = (p: Plane) => (p.onGround ? 0 : (p.altFt ?? 0) * FT_TO_M);
const climbMps = (p: Plane) => (p.onGround ? 0 : (p.vRate * FT_TO_M) / 60);

function render(planes: Plane[], ageMs: number) {
  // When this update reached us. Each position is older than that by the proxy's cache age plus that aircraft's own age (its last
  // report can be many seconds old), so the moment it was true is earlier still; planes are drawn on from there.
  const received = performance.now() - ageMs;
  const seen = new Set<string>();
  for (const p of planes) {
    seen.add(p.hex);
    showRaw(p);
    const now = received - Math.min(p.ageS, MAX_POSITION_AGE_S) * 1000;
    const existing = tracked.get(p.hex);
    const moving = p.gs >= MOVING_KT;
    // Heading from the feed, or failing that from how far the aircraft moved since the last fix.
    let heading: number | null = p.hasTrack ? p.track : null;
    if (heading === null && moving && existing) {
      const dx = (p.lon - existing.rawLon) * 111_320 * Math.cos((p.lat * Math.PI) / 180);
      const dy = (p.lat - existing.rawLat) * 110_950;
      if (Math.hypot(dx, dy) >= MIN_MOVE_M) heading = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      // The same position again means no new report, not that it has stopped: keep the heading it had.
      else if (existing.headingKnown) heading = existing.track;
    }
    const headingKnown = heading !== null || !moving;
    const snap = p.onGround ? snapToNetwork(p.lat, p.lon, heading, !moving) : null;
    // The fix is the snapped point when there is one, so the marker sits on the pavement.
    const anchor = snap ? pointAt(snap.line, snap.s, snap.dir) : p;
    if (!existing) {
      const label = document.createElement("div");
      label.className = "plane-label";
      label.textContent = p.flight || p.hex.toUpperCase();
      labelsEl.append(label);
      const lightEls = ["red", "green", "strobe"].map((kind) => Object.assign(document.createElement("i"), { className: kind }));
      lightsEl.append(...lightEls);
      aircraftLayer.add(p.hex, liveryFor(p.flight), liveryKeyFor(p.flight), specFor(p.type));
      tracked.set(p.hex, {
        info: p, ...p,
        rawLat: p.lat, rawLon: p.lon, headingKnown, snap, t: now, glideStart: received, offLat: 0, offLon: 0, glideMs: GLIDE_MS,
        drawLng: anchor.lon, drawLat: anchor.lat, shownHeading: snap ? pointAt(snap.line, snap.s, snap.dir).bearing : (heading ?? p.track),
        altM: altitudeM(p), climbMps: climbMps(p), shownAltM: altitudeM(p), lastDrawn: performance.now(),
        label, lightEls, labelW: 0, labelH: 0, labelSlot: 0,
      });
      continue;
    }
    // Where the plane is drawn right now, so the glide starts from there.
    const shown = { lat: existing.drawLat, lng: existing.drawLng };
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
    existing.glideStart = received;
    // The gap to close is between where the plane is drawn now and where this new report says it should be right now, which is
    // the report's position flown on to this moment. (Measuring against the report's own position, which can be seconds old,
    // would make the plane leap forward by its speed times that age at every update.)
    const [targetLat, targetLon] = predict(existing, performance.now());
    existing.offLat = shown.lat - targetLat;
    existing.offLon = shown.lng - targetLon;
  }
  for (const [hex, p] of tracked) {
    if (!seen.has(hex)) {
      aircraftLayer.remove(hex);
      p.label.remove();
      p.lightEls.forEach((el) => el.remove());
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
  selected = hex && tracked.has(hex) ? hex : null;
  selectedRoute = undefined;
  detail.hidden = !selected;
  if (!selected) return;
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
  // Where the plane is coming from and going to: the recorded flight if we have one that fits, otherwise the schedule, and the
  // schedule only if it fits where the plane is (see describeRoute).
  const trip = describeRoute(p, selectedRoute, board);
  lines.push(...trip.rows);
  const note = trip.note;
  detailBody.replaceChildren(
    ...lines
      .filter(Boolean)
      .map((text) => Object.assign(document.createElement("div"), { className: "row", textContent: text })),
  );
  if (note) detailBody.append(Object.assign(document.createElement("div"), { className: "note", textContent: note }));
}

document.getElementById("detail-close")!.addEventListener("click", () => select(null));
// The plane drawn nearest a point on screen, if one is close enough to count as under it.
function planeAt(x: number, y: number): string | null {
  let best: string | null = null;
  let bestDistance = Math.max(14, planePx * 0.6);
  for (const hex of tracked.keys()) {
    const at = aircraftLayer.screenPosition(hex);
    if (!at) continue;
    const d = Math.hypot(at.x - x, at.y - y);
    if (d < bestDistance) {
      best = hex;
      bestDistance = d;
    }
  }
  return best;
}

// Clicking a plane selects it; clicking bare map closes the panel.
map.on("click", (e) => select(planeAt(e.point.x, e.point.y)));
map.on("mousemove", (e) => {
  hovered = planeAt(e.point.x, e.point.y);
  map.getCanvas().style.cursor = hovered ? "pointer" : "";
});
map.on("mouseout", () => (hovered = null));
window.addEventListener("keydown", (e) => e.key === "Escape" && select(null));

// Place the flight labels, and the ring round the selected plane, from where each plane is on screen. Runs after every draw.
// Labels are kept from covering each other (see labels.ts).
function arrangeLabels() {
  const selectedAt = selected ? aircraftLayer.screenPosition(selected) : null;
  ring.hidden = !selectedAt;
  if (selectedAt) {
    const size = Math.max(26, planePx * 1.3);
    ring.style.width = ring.style.height = `${size}px`;
    ring.style.transform = `translate(${(selectedAt.x - size / 2).toFixed(1)}px, ${(selectedAt.y - size / 2).toFixed(1)}px)`;
  }

  if (lightsEl.classList.contains("on")) {
    for (const [hex, p] of tracked) {
      const spots = aircraftLayer.lightScreens(hex);
      p.lightEls.forEach((el, i) => {
        const at = spots[i];
        el.style.display = at ? "" : "none";
        if (at) el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
      });
    }
  }

  if (!labelsEl.classList.contains("on")) return;
  const items: LabelInput[] = [];
  for (const [hex, p] of tracked) {
    if (!p.labelW) {
      p.labelW = p.label.offsetWidth;
      p.labelH = p.label.offsetHeight;
    }
    const at = aircraftLayer.screenPosition(hex);
    if (!p.labelW || !at) {
      p.label.classList.add("label-hidden");
      p.labelSlot = -1;
      continue;
    }
    const rank = hex === selected || hex === hovered ? 0 : !p.onGround ? 1 : p.gs >= MOVING_KT ? 2 : 3;
    items.push({ id: hex, x: at.x, y: at.y, liftPx: 0, w: p.labelW, h: p.labelH, rank, previous: p.labelSlot });
  }
  // A plane seen from the tilted camera is foreshortened, so its labels sit closer than its full length would suggest.
  const reach = planePx * LABEL_REACH;
  for (const [hex, spot] of layoutLabels(items, reach * 2)) {
    const p = tracked.get(hex)!;
    const at = aircraftLayer.screenPosition(hex)!;
    // The default spot is centred just above the plane; the spot chosen shifts it from there.
    const left = at.x + spot.dx - p.labelW / 2;
    const top = at.y - reach - p.labelH + spot.dy;
    p.label.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
    if ((spot.slot < 0) !== (p.labelSlot < 0)) p.label.classList.toggle("label-hidden", spot.slot < 0);
    p.labelSlot = spot.slot;
  }
}
aircraftLayer.onDraw = arrangeLabels;
// Dev only: lets tests and the browser console reach the aircraft layer and the tracked planes.
if (import.meta.env.DEV) (window as unknown as { __dbg: unknown }).__dbg = { aircraftLayer, tracked, map, select };

// The planes move slowly, so about 30 frames a second looks smooth and halves the work (and battery) of redrawing the map.
const FRAME_MS = 33;
let lastFrame = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  if (now - lastFrame < FRAME_MS - 3) return;
  lastFrame = now;
  for (const p of tracked.values()) place(p, now);
  followSelected();
  aircraftLayer.repaint();
}

// --- Search and TV mode ---------------------------------------------------------------------------------------------------

const searchBox = document.getElementById("search") as HTMLInputElement;
const searchMsg = document.getElementById("search-msg")!;
const tvButton = document.getElementById("tv")!;
const TV_DWELL_MS = 14_000;
const TV_ZOOM = 16.2;
let following = false;
let tv = false;
let tvTimer: number | undefined;
const tvSeen: string[] = [];

/** While following, the camera drifts toward the selected plane instead of jumping, so it feels like a camera operator. */
function followSelected() {
  if (!following || !selected) return;
  const t = tracked.get(selected);
  if (!t) return;
  const c = map.getCenter();
  const k = 0.12;
  map.jumpTo({ center: [c.lng + (t.drawLng - c.lng) * k, c.lat + (t.drawLat - c.lat) * k] });
}

function focusOn(hex: string, zoom?: number) {
  select(hex);
  following = true;
  const t = tracked.get(hex);
  if (t && zoom !== undefined && map.getZoom() < zoom) map.easeTo({ zoom, duration: 1800 });
}

/** Stop following when the viewer takes the camera themselves. */
function stopFollowing() {
  following = false;
  if (tv) setTv(false);
}
for (const ev of ["mousedown", "touchstart", "wheel"] as const) map.getCanvas().addEventListener(ev, stopFollowing, { passive: true });

searchBox.addEventListener("input", () => (searchMsg.hidden = true));
searchBox.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const q = searchBox.value.trim().toUpperCase().replace(/\s+/g, "");
  if (!q) return;
  // Match the broadcast call sign, the tail number, or the flight number sold (AA1763 for AAL1763) via the board.
  const exact = [...tracked.values()].find((t) => t.info.flight.toUpperCase() === q || t.info.reg.toUpperCase().replace(/-/g, "") === q);
  const prefix = [...tracked.values()].find((t) => t.info.flight.toUpperCase().startsWith(q));
  const viaBoard = board?.flights.find((f) => f.number.replace(/\s+/g, "") === q && f.callSign);
  const byBoard = viaBoard ? [...tracked.values()].find((t) => t.info.flight.toUpperCase() === viaBoard.callSign) : undefined;
  const hit = exact ?? byBoard ?? prefix;
  if (!hit) {
    searchMsg.textContent = `${q} isn't in the air or at DCA right now.`;
    searchMsg.hidden = false;
    return;
  }
  searchMsg.hidden = true;
  if (tv) setTv(false);
  focusOn(hit.info.hex, 15.8);
  searchBox.blur();
});

/** The next plane worth watching: airborne and near the airport first, then moving on the ground, avoiding ones just shown. */
function nextTvPlane(): string | null {
  const scored = [...tracked.values()]
    .filter((t) => t.info.flight)
    .map((t) => {
      const d = distanceFromAirport(t.info);
      let score = d < 6000 ? 0 : d < 16000 ? 1 : 4;
      if (t.onGround && t.gs < MOVING_KT) score += 3;
      if (tvSeen.includes(t.info.hex)) score += 5;
      return { hex: t.info.hex, score: score + Math.random() };
    })
    .sort((a, b) => a.score - b.score);
  return scored[0]?.hex ?? null;
}

function tvStep() {
  const hex = nextTvPlane();
  if (!hex) return;
  tvSeen.push(hex);
  if (tvSeen.length > 8) tvSeen.shift();
  focusOn(hex, TV_ZOOM);
  const t = tracked.get(hex);
  if (t && map.getPitch() < 50) map.easeTo({ pitch: 60, duration: 1800 });
}

function setTv(on: boolean) {
  tv = on;
  tvButton.setAttribute("aria-pressed", String(on));
  tvButton.textContent = on ? "Stop TV" : "TV mode";
  window.clearInterval(tvTimer);
  if (on) {
    tvStep();
    tvTimer = window.setInterval(tvStep, TV_DWELL_MS);
  } else {
    following = false;
  }
}
tvButton.addEventListener("click", () => setTv(!tv));

// The info panel starts collapsed on narrow screens, where it would cover a third of the map.
const hud = document.getElementById("hud")!;
const hudToggle = document.getElementById("hud-toggle")!;
function setHudOpen(open: boolean) {
  hud.classList.toggle("collapsed", !open);
  hudToggle.setAttribute("aria-expanded", String(open));
}
setHudOpen(!window.matchMedia("(max-width: 600px)").matches);
hudToggle.addEventListener("click", () => setHudOpen(hud.classList.contains("collapsed")));

async function poll() {
  // Nobody is watching a hidden tab, and every skipped poll is a request the shared source does not have to answer.
  if (document.hidden) return;
  try {
    const feed = await fetchPlanes();
    render(feed.planes, feed.ageMs);
  } catch (err) {
    console.error(err);
    // Keep the planes where they are, flying on from their last known course, and say the feed is down.
    count.textContent = "· live aircraft feed unavailable (the data provider is limiting requests), retrying";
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

// DCA's flight board (where each plane came from and goes next). Optional: without it the panel uses the free flight-number schedule.
let board: Schedule | null = null;
async function pollSchedule() {
  board = await fetchSchedule();
  if (selected) renderDetail();
}

const atisEl = document.getElementById("atis")!;

// The airport's information broadcast: which runways are in use and which approaches to expect, in plain words, with the
// controller shorthand available underneath. Built with textContent because the text comes from outside.
async function pollAtis() {
  try {
    const a = await fetchAtis();
    const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
    const row = (text: string) => Object.assign(document.createElement("div"), { className: "row", textContent: text });
    const rows = [row(`Information ${a.letter}${a.at ? ` · ${clock(a.at)}` : ""}`)];
    if (a.landing && a.landing === a.departing) rows.push(row(`Landing and departing on runways ${a.landing}`));
    else {
      if (a.landing) rows.push(row(`Landing on runways ${a.landing}`));
      if (a.departing) rows.push(row(`Departing from runways ${a.departing}`));
    }
    if (a.closed.length) rows.push(row(`Closed: runway${a.closed.length > 1 ? "s" : ""} ${a.closed.join(", ")}`));
    if (a.expect) rows.push(row(`Arrivals expect ${a.expect}`));
    const full = document.createElement("details");
    full.append(Object.assign(document.createElement("summary"), { textContent: "Full broadcast" }), Object.assign(document.createElement("div"), { className: "raw", textContent: a.raw }));
    atisEl.replaceChildren(...rows, full);
  } catch (err) {
    console.error(err);
    setTimeout(pollAtis, 60_000);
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

// Tint the map for the time of day. ?time=HH:MM previews another time today.
function applySky() {
  const t = /^(\d{1,2}):(\d{2})$/.exec(view.get("time") ?? "");
  const now = new Date();
  if (t) now.setHours(Number(t[1]), Number(t[2]), 0, 0);
  const tint = skyTint(sunElevation(now, DCA.lat, DCA.lon));
  nightEl.style.background = tint.color;
  nightEl.style.opacity = String(tint.opacity);
  // After dark the aircraft are lit up so they stay visible, and show their navigation lights.
  aircraftLayer.setNight(tint.night);
  lightsEl.classList.toggle("on", tint.night > 0.4);
}
map.on("load", applySky);
setInterval(applySky, 60_000);

// Zoom buttons and a compass that also shows and resets the tilt.
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");

map.on("error", (e) => console.error("[map]", e.error?.message ?? e));

map.on("load", () => {
  if (toon) addToonLayers(map);
  else if (!satellite) addAirportLayers(map);
  // The aircraft go in last, so they draw over the map (and are hidden only by buildings in front of them).
  map.addLayer(aircraftLayer);
  loadNetwork().catch((err) => console.error(err));
  pollMetro();
  setInterval(pollMetro, METRO_POLL_MS);
  pollWeather();
  setInterval(pollWeather, WEATHER_POLL_MS);
  pollAtis();
  setInterval(pollAtis, ATIS_POLL_MS);
  pollSchedule();
  setInterval(pollSchedule, SCHEDULE_POLL_MS);
  poll();
  setInterval(poll, POLL_MS);
  requestAnimationFrame(frame);
});
