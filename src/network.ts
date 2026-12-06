import { DCA } from "./airport";

// The airport's drivable surface (runways, taxiways, taxilanes, stands) as polylines in local metres,
// so aircraft on the ground can be snapped to it and move along it instead of in straight lines.

const KX = 111_320 * Math.cos((DCA.lat * Math.PI) / 180); // metres per degree of longitude
const KY = 110_950; // metres per degree of latitude

const SURFACES = new Set(["runway", "taxiway", "taxilane", "parking_position"]);
/** Snapping gives up beyond this distance from any surface. */
const MAX_SNAP_M = 50;
/** Metres of snap distance one degree of heading mismatch is worth, so a plane prefers the way it is facing. */
const HEADING_WEIGHT_M = 0.3;

export interface Line {
  kind: string;
  /** Each point's original lon,lat as text: OSM ways that join share identical nodes, so equal keys mean a junction. */
  keys: string[];
  /** For stands: which end (0 = start, 1 = end) points at the terminal, i.e. where an aircraft parks nose-in. */
  noseEnd?: 0 | 1;
  pts: [number, number][];
  /** Cumulative length at each point. */
  cum: number[];
  length: number;
}

export interface Snap {
  line: Line;
  /** Distance along the line, in metres. */
  s: number;
  /** +1 if the aircraft travels towards the line's end, -1 towards its start. */
  dir: 1 | -1;
}

let lines: Line[] = [];
/** Junction key -> every (line, point index) that passes through it. */
let junctions = new Map<string, { line: Line; idx: number }[]>();

/** Largest turn, in degrees, a taxiing aircraft will make when carrying on at a junction. */
const MAX_TURN_DEG = 120;

const toLocal = (lat: number, lon: number): [number, number] => [(lon - DCA.lon) * KX, (lat - DCA.lat) * KY];
const toLatLon = (x: number, y: number): [number, number] => [DCA.lat + y / KY, DCA.lon + x / KX];

const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/** How far back from its nose end a parked aircraft's centre sits, in metres. */
const NOSE_SETBACK_M = 20;

type Geometry = { type: string; coordinates: [number, number][] | [number, number][][] };

export async function loadNetwork(): Promise<void> {
  const res = await fetch("/airport.geojson");
  if (!res.ok) throw new Error(`airport.geojson ${res.status}`);
  const data = (await res.json()) as {
    features: { properties: { aeroway: string }; geometry: Geometry }[];
  };
  // Terminal outlines and jet bridges as segments: what a stand's nose end points at.
  const walls: [number, number, number, number][] = [];
  for (const f of data.features) {
    if (f.properties.aeroway !== "terminal" && f.properties.aeroway !== "jet_bridge") continue;
    const ring = f.geometry.type === "Polygon" ? (f.geometry.coordinates as [number, number][][])[0] : (f.geometry.coordinates as [number, number][]);
    const pts = ring.map(([lon, lat]) => toLocal(lat, lon));
    for (let i = 1; i < pts.length; i++) walls.push([...pts[i - 1], ...pts[i]]);
  }
  const nearest = ([px, py]: [number, number]) => {
    let min = Infinity;
    for (const [ax, ay, bx, by] of walls) {
      const dx = bx - ax;
      const dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
      min = Math.min(min, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
    return min;
  };

  lines = data.features
    .filter((f) => SURFACES.has(f.properties.aeroway) && f.geometry.type === "LineString")
    .map((f) => {
      const pts = (f.geometry.coordinates as [number, number][]).map(([lon, lat]) => toLocal(lat, lon));
      const cum = [0];
      for (let i = 1; i < pts.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      }
      const kind = f.properties.aeroway;
      const keys = (f.geometry.coordinates as [number, number][]).map(([lon, lat]) => `${lon},${lat}`);
      const noseEnd = kind === "parking_position" ? (nearest(pts[pts.length - 1]) < nearest(pts[0]) ? 1 : 0) : undefined;
      return { kind, keys, noseEnd, pts, cum, length: cum[cum.length - 1] };
    });

  junctions = new Map();
  for (const line of lines) {
    line.keys.forEach((key, idx) => {
      const at = junctions.get(key);
      if (at) at.push({ line, idx });
      else junctions.set(key, [{ line, idx }]);
    });
  }
}

/** Snap a ground position to the nearest surface, preferring lines that run the way the aircraft is heading. */
export function snapToNetwork(lat: number, lon: number, trackDeg: number | null, parked: boolean): Snap | null {
  const [px, py] = toLocal(lat, lon);
  let best: Snap | null = null;
  let bestScore = Infinity;
  for (const line of lines) {
    for (let i = 1; i < line.pts.length; i++) {
      const [ax, ay] = line.pts[i - 1];
      const [bx, by] = line.pts[i];
      const dx = bx - ax;
      const dy = by - ay;
      const segLen = line.cum[i] - line.cum[i - 1];
      if (segLen === 0) continue;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (segLen * segLen)));
      const dist = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (dist > MAX_SNAP_M) continue;
      const bearing = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      // With no known heading the line is matched on distance alone, and the direction is a guess.
      const dir = trackDeg === null || angleDiff(trackDeg, bearing) <= 90 ? 1 : -1;
      const mismatch = trackDeg === null || parked ? 0 : angleDiff(trackDeg, dir === 1 ? bearing : (bearing + 180) % 360);
      const score = dist + mismatch * HEADING_WEIGHT_M;
      if (score < bestScore) {
        bestScore = score;
        best = { line, s: line.cum[i - 1] + t * segLen, dir };
      }
    }
  }
  // A parked aircraft sits nose-in at its stand: centre a little back from the end that points at the terminal.
  if (best && parked && best.line.kind === "parking_position") {
    const { line } = best;
    const setback = Math.min(NOSE_SETBACK_M, line.length / 2);
    best = line.noseEnd === 1 ? { line, s: line.length - setback, dir: 1 } : { line, s: setback, dir: -1 };
  }
  return best;
}

/** Position and travel bearing at distance `s` along a line. */
export function pointAt(line: Line, s: number, dir: 1 | -1): { lat: number; lon: number; bearing: number } {
  const d = Math.max(0, Math.min(line.length, s));
  let i = 1;
  while (i < line.pts.length - 1 && line.cum[i] < d) i++;
  const [ax, ay] = line.pts[i - 1];
  const [bx, by] = line.pts[i];
  const segLen = line.cum[i] - line.cum[i - 1] || 1;
  const t = (d - line.cum[i - 1]) / segLen;
  const [lat, lon] = toLatLon(ax + t * (bx - ax), ay + t * (by - ay));
  const bearing = ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + (dir === 1 ? 0 : 180) + 360) % 360;
  return { lat, lon, bearing };
}

const bearingBetween = (a: [number, number], b: [number, number]) =>
  ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;

/** Which connecting line an aircraft carries on to when it runs off the end of `from`, keeping its heading best. */
function continueAt(from: Snap): Snap | null {
  const { line, dir } = from;
  const last = line.pts.length - 1;
  const idx = dir === 1 ? last : 0;
  const heading = bearingBetween(line.pts[dir === 1 ? last - 1 : 1], line.pts[idx]);

  let best: Snap | null = null;
  let bestTurn = MAX_TURN_DEG;
  for (const c of junctions.get(line.keys[idx]) ?? []) {
    if (c.line === line) continue;
    for (const d of [1, -1] as const) {
      const next = c.idx + d;
      if (next < 0 || next >= c.line.pts.length) continue;
      const turn = angleDiff(heading, bearingBetween(c.line.pts[c.idx], c.line.pts[next]));
      if (turn < bestTurn) {
        bestTurn = turn;
        best = { line: c.line, s: c.line.cum[c.idx], dir: d };
      }
    }
  }
  return best;
}

/** Move an aircraft `metres` along the network, carrying on through junctions; stops at a dead end. */
export function advance(from: Snap, metres: number): Snap {
  let at = from;
  let left = metres;
  for (let hops = 0; hops < 50; hops++) {
    const room = at.dir === 1 ? at.line.length - at.s : at.s;
    if (left <= room) return { line: at.line, s: at.s + at.dir * left, dir: at.dir };
    left -= room;
    const edge: Snap = { line: at.line, s: at.dir === 1 ? at.line.length : 0, dir: at.dir };
    const next = continueAt(edge);
    if (!next) return edge;
    at = next;
  }
  return at;
}
