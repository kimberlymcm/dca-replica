import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Livery } from "./airlines";
import type { AircraftSpec } from "./aircraft-types";

// An aircraft built from simple shapes, in metres, to the dimensions in its AircraftSpec. The model's own axes: +x is the right
// wing, +y is the nose and +z is up; the origin is the middle of the fuselage.

/** The length the size scale-up is measured against (an A320), so a bigger plane stays bigger when planes are enlarged to be seen. */
export const REFERENCE_LENGTH_M = 37.4;

const color = (hex: string) => new THREE.Color(hex);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Give every vertex of a part one colour. */
function paint(geometry: THREE.BufferGeometry, hex: string): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute("uv");
  const c = color(hex);
  const colors = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) [colors[i], colors[i + 1], colors[i + 2]] = [c.r, c.g, c.b];
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

/** A copy of a geometry reflected across the x = 0 plane, with its triangles re-wound so they still face outwards. */
function mirrorX(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  g.scale(-1, 1, 1);
  for (const name of Object.keys(g.attributes)) {
    const a = g.attributes[name];
    // Swap the 2nd and 3rd vertex of each triangle.
    for (let tri = 0; tri < a.count; tri += 3) {
      for (let k = 0; k < a.itemSize; k++) {
        const v1 = a.getComponent(tri + 1, k);
        a.setComponent(tri + 1, k, a.getComponent(tri + 2, k));
        a.setComponent(tri + 2, k, v1);
      }
    }
  }
  return g;
}

// --- Layout: the outlines everything is built from (also used for the shadow) -------------------------------------------

// Fuselage cross-section along its length, tail to nose, as (radius, position) in fractions of the radius and the half length.
const FUSELAGE: [number, number][] = [
  [0.025, -0.995], [0.2, -0.963], [0.4, -0.888], [0.625, -0.749], [0.825, -0.588], [0.94, -0.428], [0.985, -0.267], [1, -0.107],
  [1, 0.107], [1, 0.321], [1, 0.481], [0.975, 0.615], [0.89, 0.738], [0.7, 0.845], [0.45, 0.925], [0.2, 0.979], [0, 1],
];

function fuselageProfile(s: AircraftSpec): THREE.Vector2[] {
  return FUSELAGE.map(([r, y]) => new THREE.Vector2(r * s.radius, (y * s.length) / 2));
}

type Outline = [number, number][];

interface Layout {
  hs: number;
  wing: Outline;
  wingZ: number;
  wingThickness: number;
  stab: Outline;
  stabZ: number;
  finBaseZ: number;
  finHeight: number;
  /** Where the wing's leading edge is at a given distance out from the fuselage axis. */
  leadingEdgeAt: (x: number) => number;
}

function layoutOf(s: AircraftSpec): Layout {
  const L = s.length;
  const hs = s.span / 2;
  const root = s.radius * 0.25;
  const tip = hs * 0.96;
  const tan = Math.tan(rad(s.sweep));
  const rootLE = s.engines === "piston1" || s.engines === "prop2" ? 0.06 * L : 0.096 * L;
  const chordRoot = (s.engines === "piston1" ? 0.15 : 0.2) * s.span;
  const chordTip = (s.engines === "piston1" ? 0.6 : 0.3) * chordRoot;
  const tipLE = rootLE - (tip - root) * tan;
  const wing: Outline = [[root, rootLE], [tip, tipLE], [tip, tipLE - chordTip], [root, rootLE - chordRoot]];
  const wingZ = s.highWing ? 0.45 * s.radius : -0.58 * s.radius;

  const finHeight = (L < 12 ? 0.2 : 0.152) * L * (s.tail === "T" ? 1.15 : 1);
  const finBaseZ = 0.8 * s.radius;
  const stabSpan = (L < 12 ? 0.2 : 0.176) * L;
  const stabLE = -0.37 * L;
  const stab: Outline = [[0.4, stabLE], [stabSpan, stabLE - 0.1 * L], [stabSpan, stabLE - 0.1 * L - 0.037 * L], [0.4, stabLE - 0.092 * L]];
  const stabZ = s.tail === "T" ? finBaseZ + finHeight * 0.97 : 0.2 * s.radius + 0.2;

  return {
    hs, wing, wingZ, wingThickness: 0.0097 * s.span, stab, stabZ, finBaseZ, finHeight,
    leadingEdgeAt: (x) => rootLE - Math.max(0, x - root) * tan,
  };
}

// --- Parts --------------------------------------------------------------------------------------------------------------

function fuselage(l: Livery, s: AircraftSpec): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(fuselageProfile(s), 40).toNonIndexed();
  g.deleteAttribute("uv");
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const half = s.length / 2;
  const colors = new Float32Array(pos.count * 3);
  const body = color(l.body);
  const belly = color(l.belly);
  const stripe = color(l.stripe);
  const tail = color(l.tail);
  const glass = color("#2c3a42");
  const out = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / half; // -1 at the tail, +1 at the nose
    const nx = nor.getX(i);
    const nz = nor.getZ(i);
    // Upper fuselage in the body colour, fading to the belly colour underneath.
    out.copy(belly).lerp(body, smooth(-0.55, -0.1, nz));
    // A cheat line along the windows.
    if (t > -0.64 && t < 0.72) out.lerp(stripe, smooth(0.1, 0.16, nz) * (1 - smooth(0.26, 0.32, nz)));
    // The tail cone takes the tail colour.
    out.lerp(tail, smooth(-0.72, -0.86, t) * 0.9);
    // Cockpit windows.
    if (t > 0.76 && t < 0.88) out.lerp(glass, smooth(0.25, 0.4, nz) * (1 - smooth(0.7, 0.85, Math.abs(nx))));
    colors[i * 3] = out.r;
    colors[i * 3 + 1] = out.g;
    colors[i * 3 + 2] = out.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

/** A thin swept surface from a top-down outline (x, y), `thickness` deep, mirrored for the left side. */
function surface(outline: Outline, thickness: number, z: number, hex: string, tilt = 0, lift = 0): THREE.BufferGeometry[] {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const right = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  right.translate(0, 0, lift); // (lift is measured on the wing itself, so it tilts with it)
  right.rotateY(-tilt); // positive tilt lifts the tip
  right.translate(0, 0, z);
  return [paint(right, hex), paint(mirrorX(right), hex)];
}

function wings(l: Livery, s: AircraftSpec, lay: Layout): THREE.BufferGeometry[] {
  const dihedral = s.engines === "prop2" || s.engines === "piston1" ? 0.04 : 0.075;
  const parts = surface(lay.wing, lay.wingThickness, lay.wingZ, l.wing, dihedral);
  // Flaps, ailerons and leading-edge slats, as slightly darker panels on the wing's upper surface.
  const [[rx, rLE], [tx, tLE], , [, rTE]] = lay.wing;
  const tTE = lay.wing[2][1];
  const panelColor = new THREE.Color(l.wing).lerp(new THREE.Color("#6f7880"), 0.3).getStyle();
  const panel = (t0: number, t1: number, from: number, to: number) => {
    const at = (t: number): [number, number, number] => [rx + (tx - rx) * t, rTE + (tTE - rTE) * t, rLE + (tLE - rLE) * t];
    const [x0, te0, le0] = at(t0);
    const [x1, te1, le1] = at(t1);
    const c0 = le0 - te0;
    const c1 = le1 - te1;
    const outline: Outline = [[x0, te0 + from * c0], [x1, te1 + from * c1], [x1, te1 + to * c1], [x0, te0 + to * c0]];
    parts.push(...surface(outline, 0.025, lay.wingZ, panelColor, dihedral, lay.wingThickness));
  };
  panel(0.1, 0.52, 0.03, 0.3); // flaps
  panel(0.62, 0.94, 0.03, 0.26); // ailerons
  panel(0.08, 0.94, 0.88, 0.99); // slats
  if (s.winglets) {
    const h = 0.048 * s.span;
    for (const side of [1, -1]) {
      const w = new THREE.BoxGeometry(0.0045 * s.span, 0.036 * s.span, h);
      w.rotateY(side * -0.12);
      const [tx, ty] = lay.wing[1];
      w.translate(side * (tx + 0.3), ty - 0.5 * 0.3 * 0.2 * s.span, lay.wingZ + h * 0.45 + Math.sin(dihedral) * tx);
      parts.push(paint(w, l.tail));
    }
  }
  return parts;
}

function tailplane(l: Livery, s: AircraftSpec, lay: Layout): THREE.BufferGeometry[] {
  const L = s.length;
  const parts = surface(lay.stab, 0.0055 * L + 0.08, lay.stabZ, l.wing, 0.03);
  // The vertical fin, built from horizontal pieces (one per colour band), each drawn in the y-z plane and turned to stand up.
  const z0 = lay.finBaseZ;
  const z1 = z0 + lay.finHeight;
  const finDepth = 0.0085 * L + 0.06;
  // The fin's leading and trailing edges, as a position along the aircraft at a height.
  const leading = (z: number) => -0.262 * L + (-0.417 * L + 0.262 * L) * ((z - z0) / (z1 - z0));
  const trailing = (z: number) => -0.487 * L + (-0.489 * L + 0.487 * L) * ((z - z0) / (z1 - z0));
  // One piece per band (or a single piece in the tail colour), so the bands have crisp edges.
  const bands = l.finBands ?? [l.tail];
  bands.forEach((hex, i) => {
    const za = z0 + (lay.finHeight * i) / bands.length;
    const zb = z0 + (lay.finHeight * (i + 1)) / bands.length;
    const piece = new THREE.Shape([new THREE.Vector2(leading(za), za), new THREE.Vector2(leading(zb), zb), new THREE.Vector2(trailing(zb), zb), new THREE.Vector2(trailing(za), za)]);
    const g = new THREE.ExtrudeGeometry(piece, { depth: finDepth, bevelEnabled: false });
    g.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1)); // (x, y, depth) -> (depth, x, y)
    g.translate(-finDepth / 2, 0, 0);
    parts.push(paint(g, hex));
  });
  if (l.finDisc) {
    for (const side of [1, -1]) {
      const d = new THREE.CircleGeometry(0.17 * lay.finHeight, 24);
      d.rotateY((side * Math.PI) / 2);
      d.translate(side * (finDepth / 2 + 0.012), -0.352 * L, z0 + 0.56 * lay.finHeight);
      parts.push(paint(d, l.finDisc));
    }
  }
  return parts;
}

function cowl(l: Livery, hex: string, er: number, length: number, x: number, y: number, z: number): THREE.BufferGeometry[] {
  const c = new THREE.CylinderGeometry(er * 0.98, er, length, 24);
  c.translate(x, y, z);
  const inlet = new THREE.CircleGeometry(er * 0.78, 20);
  inlet.rotateX(-Math.PI / 2); // face forward
  inlet.translate(x, y + length / 2 + 0.02, z);
  // A fan hub in the middle of the inlet, and an exhaust cone at the back.
  const hub = new THREE.ConeGeometry(er * 0.24, er * 0.55, 12).translate(x, y + length / 2 + er * 0.2, z);
  const exhaust = new THREE.ConeGeometry(er * 0.5, er * 1.0, 14).rotateX(Math.PI).translate(x, y - length / 2 - er * 0.42, z);
  return [paint(c, hex), paint(inlet, "#3a4046"), paint(hub, "#a2a9af"), paint(exhaust, "#4a5157")];
}

function propeller(radius: number, x: number, y: number, z: number): THREE.BufferGeometry[] {
  const blade = (w: number, h: number) => paint(new THREE.BoxGeometry(w, 0.07, h).translate(x, y, z), "#2b3236");
  return [blade(radius * 2, 0.22), blade(0.22, radius * 2), paint(new THREE.SphereGeometry(0.2, 12, 8).translate(x, y - 0.1, z), "#8a9096")];
}

function engines(l: Livery, s: AircraftSpec, lay: Layout): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const er = s.engineRadius;
  const cowlHex = l.engine ?? l.wing;
  switch (s.engines) {
    case "wing2":
    case "wing4": {
      const xs = s.engines === "wing2" ? [0.337 * lay.hs] : [0.3 * lay.hs, 0.62 * lay.hs];
      const length = 4.4 * er;
      for (const side of [1, -1]) {
        for (const ax of xs) {
          const x = side * ax;
          const y = lay.leadingEdgeAt(ax) + 0.4 * length;
          const z = lay.wingZ - 0.85 * er;
          parts.push(...cowl(l, cowlHex, er, length, x, y, z));
          parts.push(paint(new THREE.BoxGeometry(0.45 * er, length * 0.6, 0.9 * er).translate(x, y - 0.3 * length, z + 0.8 * er), l.wing));
        }
      }
      break;
    }
    case "rear2": {
      const length = 4.2 * er;
      for (const side of [1, -1]) {
        const x = side * (s.radius + er * 1.1);
        const y = -0.3 * s.length;
        const z = 0.3 * s.radius;
        parts.push(...cowl(l, cowlHex, er, length, x, y, z));
        parts.push(paint(new THREE.BoxGeometry(er * 1.1, length * 0.6, 0.3 * er).translate(side * (s.radius + er * 0.1), y, z), l.wing));
      }
      break;
    }
    case "prop2": {
      for (const side of [1, -1]) {
        const x = side * 0.3 * lay.hs;
        const y = lay.leadingEdgeAt(0.3 * lay.hs) + 0.9;
        const z = lay.wingZ - 0.25;
        const nacelle = new THREE.CylinderGeometry(0.5, 0.58, 3.4, 16).translate(x, y, z);
        parts.push(paint(nacelle, l.wing));
        parts.push(...propeller(er, x, y + 1.75, z));
      }
      break;
    }
    case "piston1":
      parts.push(...propeller(er, 0, s.length / 2 + 0.12, 0));
      break;
    case "heli":
      break;
  }
  return parts;
}

/** A helicopter: egg-shaped cabin, tail boom and fin, skids and a crossed pair of main-rotor blades. */
function helicopter(l: Livery, s: AircraftSpec): THREE.BufferGeometry {
  const L = s.length;
  const R = s.radius;
  const cabin = new THREE.LatheGeometry(
    [[0.1, -0.08], [0.7, -0.03], [1, 0.07], [1.05, 0.2], [0.95, 0.33], [0.55, 0.42], [0.1, 0.47]].map(([r, y]) => new THREE.Vector2(r * R, y * L)),
    28,
  );
  cabin.scale(1, 1, 1.05);
  const parts = [paint(cabin, l.body)];
  const boom = new THREE.CylinderGeometry(0.1 * R, 0.3 * R, 0.5 * L, 14).translate(0, -0.32 * L, 0.35 * R);
  parts.push(paint(boom, l.body));
  const fin = new THREE.BoxGeometry(0.1, 0.12 * L, 0.9 * R).translate(0, -0.55 * L, 0.7 * R);
  parts.push(paint(fin, l.tail));
  const stab = new THREE.BoxGeometry(0.8 * R, 0.1 * L, 0.06).translate(0, -0.5 * L, 0.4 * R);
  parts.push(paint(stab, l.wing));
  for (const side of [1, -1]) {
    parts.push(paint(new THREE.BoxGeometry(0.09, 0.62 * L, 0.09).translate(side * 0.8 * R, 0.1 * L, -1.0 * R), "#2b3236"));
    for (const y of [0.0, 0.22]) parts.push(paint(new THREE.BoxGeometry(0.08, 0.08, 0.9 * R).translate(side * 0.8 * R, y * L, -0.55 * R), "#2b3236"));
  }
  parts.push(paint(new THREE.CylinderGeometry(0.1, 0.1, 0.5 * R, 8).rotateX(Math.PI / 2).translate(0, 0.2 * L, 1.3 * R), "#444b50"));
  const top = 1.55 * R;
  parts.push(paint(new THREE.BoxGeometry(s.span, 0.2, 0.05).translate(0, 0.2 * L, top), "#2b3236"));
  parts.push(paint(new THREE.BoxGeometry(0.2, s.span, 0.05).translate(0, 0.2 * L, top), "#2b3236"));
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  return merged;
}

/** Fuselage radius at a position along its length (m from the middle, positive towards the nose). */
function radiusAt(s: AircraftSpec, y: number): number {
  const t = (2 * y) / s.length;
  for (let i = 1; i < FUSELAGE.length; i++) {
    const [r0, t0] = FUSELAGE[i - 1];
    const [r1, t1] = FUSELAGE[i];
    if (t <= t1) return s.radius * (r0 + ((r1 - r0) * (t - t0)) / (t1 - t0));
  }
  return 0;
}

/** Rows of passenger windows down both sides: tiny dark quads just off the skin. */
function windows(s: AircraftSpec): THREE.BufferGeometry[] {
  if (s.engines === "heli" || s.engines === "piston1") return [];
  const big = s.radius > 2.6;
  const pitch = big ? 0.64 : s.radius < 1.0 ? 0.5 : 0.56;
  const half = s.length / 2;
  const theta = rad(big ? 24 : 21);
  const hw = 0.16;
  const hh = 0.12 * Math.sqrt(s.radius / 1.97 + 0.2);
  const positions: number[] = [];
  const normals: number[] = [];
  const quad = (c: THREE.Vector3, n: THREE.Vector3) => {
    const a = new THREE.Vector3(0, 1, 0);
    const b = new THREE.Vector3().crossVectors(n, a).normalize();
    const corner = (i: number, j: number) => c.clone().addScaledVector(a, i * hw).addScaledVector(b, j * hh);
    for (const v of [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, -1), corner(1, 1), corner(-1, 1)]) {
      positions.push(v.x, v.y, v.z);
      normals.push(n.x, n.y, n.z);
    }
  };
  for (let y = -0.62 * half; y <= 0.66 * half; y += pitch) {
    const r = radiusAt(s, y) + 0.012;
    for (const side of [1, -1]) {
      const n = new THREE.Vector3(side * Math.cos(theta), 0, Math.sin(theta));
      quad(new THREE.Vector3(n.x * r, y, n.z * r), n);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return [paint(g, "#1d2b34")];
}

/** How high the fuselage's axis is above the ground when the aircraft stands on its wheels (m). */
export function groundClearance(s: AircraftSpec): number {
  if (s.engines === "heli") return s.radius + 0.1;
  if (s.engines === "piston1") return s.radius + 0.55;
  return s.radius * 1.9 + 0.3;
}

/** Landing gear: a nose leg and two main legs with wheels, reaching down to the ground. Null for helicopters (their skids are in the model). */
export function buildGear(s: AircraftSpec): THREE.BufferGeometry | null {
  if (s.engines === "heli") return null;
  const lay = layoutOf(s);
  const R = s.radius;
  const floor = -groundClearance(s); // where the ground is, in the model's own axes
  const wheelR = Math.max(0.28, 0.2 * R + 0.12);
  const wheelW = wheelR * 0.75;
  const parts: THREE.BufferGeometry[] = [];

  const leg = (x: number, y: number, topZ: number, pairs: number) => {
    const bottom = floor + wheelR;
    parts.push(paint(new THREE.CylinderGeometry(0.075 * wheelR / 0.28 + 0.03, 0.095 * wheelR / 0.28 + 0.03, topZ - bottom, 10).translate(x, y, (topZ + bottom) / 2), "#aab1b7"));
    for (let k = 0; k < pairs; k++) {
      const yy = y + (pairs === 1 ? 0 : (k - (pairs - 1) / 2) * wheelR * 2.3);
      for (const dx of [-1, 1]) {
        parts.push(paint(new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 18).rotateZ(Math.PI / 2).translate(x + dx * wheelW * 0.62, yy, bottom), "#1c2023"));
        parts.push(paint(new THREE.CylinderGeometry(wheelR * 0.55, wheelR * 0.55, wheelW * 1.02, 12).rotateZ(Math.PI / 2).translate(x + dx * wheelW * 0.62, yy, bottom), "#8b9298"));
      }
    }
  };
  const rootLE = lay.wing[0][1];
  const rootTE = lay.wing[3][1];
  const mainY = rootTE + 0.4 * (rootLE - rootTE);
  const mainX = Math.min(0.12 * s.span, 0.42 * lay.hs);
  const pairs = R > 2.6 ? 2 : 1;
  for (const side of [1, -1]) leg(side * mainX, mainY, lay.wingZ + 0.2, pairs);
  leg(0, 0.3 * s.length, -0.6 * R, 1);
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  return merged;
}

/** The whole aircraft as one geometry with vertex colours; built once per livery and type and shared by every aircraft. */
export function buildAircraft(l: Livery, s: AircraftSpec): THREE.BufferGeometry {
  if (s.engines === "heli") return helicopter(l, s);
  const lay = layoutOf(s);
  const merged = mergeGeometries([fuselage(l, s), ...windows(s), ...wings(l, s, lay), ...tailplane(l, s, lay), ...engines(l, s, lay)], false);
  merged.computeBoundingSphere();
  return merged;
}

/** A flat black silhouette on the ground, for the shadow: every part at one height so overlaps do not darken twice. */
export function buildShadow(s: AircraftSpec): THREE.BufferGeometry {
  const shapes: THREE.Shape[] = [];
  const profile = fuselageProfile(s);
  if (s.engines === "heli") {
    const L = s.length;
    const R = s.radius;
    const cabin = new THREE.Shape();
    cabin.absellipse(0, 0.2 * L, R, 0.28 * L, 0, Math.PI * 2, false, 0);
    shapes.push(cabin);
    shapes.push(new THREE.Shape([new THREE.Vector2(-0.12 * R, -0.08 * L), new THREE.Vector2(0.12 * R, -0.08 * L), new THREE.Vector2(0.3 * R, -0.56 * L), new THREE.Vector2(-0.3 * R, -0.56 * L)]));
    for (const [w, h] of [[s.span, 0.2], [0.2, s.span]]) shapes.push(new THREE.Shape([new THREE.Vector2(-w / 2, 0.2 * L - h / 2), new THREE.Vector2(w / 2, 0.2 * L - h / 2), new THREE.Vector2(w / 2, 0.2 * L + h / 2), new THREE.Vector2(-w / 2, 0.2 * L + h / 2)]));
  } else {
    const lay = layoutOf(s);
    const outline: THREE.Vector2[] = [...profile, ...[...profile].reverse().map((p) => new THREE.Vector2(-p.x, p.y))];
    shapes.push(new THREE.Shape(outline));
    for (const side of [1, -1]) {
      for (const o of [lay.wing, lay.stab]) shapes.push(new THREE.Shape(o.map(([x, y]) => new THREE.Vector2(side * x, y))));
    }
  }
  const g = new THREE.ShapeGeometry(shapes);
  g.deleteAttribute("uv");
  return g;
}

/** Where an aircraft's navigation lights sit, in the model's own axes: left wingtip (red), right wingtip (green), tail (white). */
export function lightPoints(s: AircraftSpec): { left: [number, number, number]; right: [number, number, number]; tail: [number, number, number] } {
  if (s.engines === "heli") {
    return { left: [-s.radius, 0.15 * s.length, 0], right: [s.radius, 0.15 * s.length, 0], tail: [0, -0.56 * s.length, 1.0 * s.radius] };
  }
  const lay = layoutOf(s);
  const [tipX, tipLE] = lay.wing[1];
  const z = lay.wingZ + Math.sin(0.075) * tipX;
  return {
    left: [-tipX, tipLE - 0.3 * s.span * 0.2 * 0.5, z],
    right: [tipX, tipLE - 0.3 * s.span * 0.2 * 0.5, z],
    tail: [0, -0.488 * s.length, lay.finBaseZ + lay.finHeight],
  };
}
