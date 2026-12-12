import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Livery } from "./airlines";

// A narrow-body airliner (A320 / 737 size) built from simple shapes, in metres. The model's own axes: +x is the right wing,
// +y is the nose and +z is up. The origin is the middle of the fuselage.

export const LENGTH_M = 37.4;

const color = (hex: string) => new THREE.Color(hex);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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

// Fuselage cross-section radius along its length, tail to nose: (radius, y).
const FUSELAGE: [number, number][] = [
  [0.05, -18.6], [0.4, -18.0], [0.8, -16.6], [1.25, -14], [1.65, -11], [1.88, -8], [1.97, -5], [2.0, -2],
  [2.0, 2], [2.0, 6], [2.0, 9], [1.95, 11.5], [1.78, 13.8], [1.4, 15.8], [0.9, 17.3], [0.4, 18.3], [0, 18.7],
];

function fuselage(l: Livery): THREE.BufferGeometry {
  const g = new THREE.LatheGeometry(FUSELAGE.map(([r, y]) => new THREE.Vector2(r, y)), 40).toNonIndexed();
  g.deleteAttribute("uv");
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const body = color(l.body);
  const belly = color(l.belly);
  const stripe = color(l.stripe);
  const tail = color(l.tail);
  const glass = color("#2c3a42");
  const out = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const nx = nor.getX(i);
    const nz = nor.getZ(i);
    // Upper fuselage in the body colour, fading to the belly colour underneath.
    out.copy(belly).lerp(body, smooth(-0.55, -0.1, nz));
    // A cheat line along the windows.
    if (y > -12 && y < 13.5) out.lerp(stripe, smooth(0.1, 0.16, nz) * (1 - smooth(0.26, 0.32, nz)));
    // The tail cone takes the tail colour.
    out.lerp(tail, smooth(-13.5, -16, y) * 0.9);
    // Cockpit windows.
    if (y > 14.2 && y < 16.4) out.lerp(glass, smooth(0.25, 0.4, nz) * (1 - smooth(0.7, 0.85, Math.abs(nx))));
    colors[i * 3] = out.r;
    colors[i * 3 + 1] = out.g;
    colors[i * 3 + 2] = out.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

/** A copy of a (non-indexed) geometry reflected across the x = 0 plane, with its triangles re-wound so they still face outwards. */
function mirrorX(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  g.scale(-1, 1, 1);
  for (const name of Object.keys(g.attributes)) {
    const a = g.attributes[name];
    const n = a.itemSize;
    // Swap the 2nd and 3rd vertex of each triangle.
    for (let tri = 0; tri < a.count; tri += 3) {
      for (let k = 0; k < n; k++) {
        const v1 = a.getComponent(tri + 1, k);
        a.setComponent(tri + 1, k, a.getComponent(tri + 2, k));
        a.setComponent(tri + 2, k, v1);
      }
    }
  }
  return g;
}

/** A thin swept surface from a top-down outline (x, y), `thickness` deep, mirrored for the left side. */
function surface(outline: [number, number][], thickness: number, z: number, hex: string, tilt = 0): THREE.BufferGeometry[] {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const right = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  right.rotateY(-tilt); // positive tilt lifts the tip
  right.translate(0, 0, z);
  const left = mirrorX(right);
  return [paint(right, hex), paint(left, hex)];
}

const WING_OUTLINE: [number, number][] = [[0.5, 3.6], [16.8, -7.4], [16.8, -9.6], [0.5, -3.4]];
const STAB_OUTLINE: [number, number][] = [[0.4, -13.8], [6.6, -17.6], [6.6, -19.0], [0.4, -17.2]];

function wings(l: Livery): THREE.BufferGeometry[] {
  const parts = surface(WING_OUTLINE, 0.34, -1.15, l.wing, 0.075);
  // Winglets, standing up at the tips.
  for (const side of [1, -1]) {
    const w = new THREE.BoxGeometry(0.14, 1.3, 1.7);
    w.rotateY(side * -0.12);
    w.translate(side * 17.25, -8.5, 0.35);
    parts.push(paint(w, l.tail));
  }
  return parts;
}

function tailplane(l: Livery): THREE.BufferGeometry[] {
  const parts = surface(STAB_OUTLINE, 0.2, 0.45, l.wing, 0.03);
  // The vertical fin, drawn in the y-z plane and turned to stand up.
  const fin = new THREE.Shape([new THREE.Vector2(-9.8, 1.6), new THREE.Vector2(-15.6, 7.3), new THREE.Vector2(-18.3, 7.3), new THREE.Vector2(-18.2, 1.6)]);
  const finGeometry = new THREE.ExtrudeGeometry(fin, { depth: 0.32, bevelEnabled: false });
  finGeometry.applyMatrix4(new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1)); // (x, y, depth) -> (depth, x, y)
  finGeometry.translate(-0.16, 0, 0);
  parts.push(paint(finGeometry, l.tail));
  return parts;
}

function engines(l: Livery): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  for (const side of [1, -1]) {
    const x = side * 5.9;
    const cowl = new THREE.CylinderGeometry(1.08, 1.14, 4.8, 24);
    cowl.translate(x, 1.7, -2.05);
    parts.push(paint(cowl, l.engine ?? l.wing));
    const inlet = new THREE.CircleGeometry(0.86, 20);
    inlet.rotateX(-Math.PI / 2); // face forward
    inlet.translate(x, 4.12, -2.05);
    parts.push(paint(inlet, "#3a4046"));
    const pylon = new THREE.BoxGeometry(0.5, 2.8, 1.0);
    pylon.translate(x, 1.4, -1.3);
    parts.push(paint(pylon, l.wing));
  }
  return parts;
}

/** The whole aircraft as one geometry with vertex colours; built once per livery and shared by every aircraft wearing it. */
export function buildAircraft(l: Livery): THREE.BufferGeometry {
  const parts = [fuselage(l), ...wings(l), ...tailplane(l), ...engines(l)];
  const merged = mergeGeometries(parts, false);
  merged.computeBoundingSphere();
  return merged;
}

/** A flat black silhouette on the ground, for the shadow: every part at one height so overlaps do not darken twice. */
export function buildShadow(): THREE.BufferGeometry {
  const shapes: THREE.Shape[] = [];
  const fuselageOutline: THREE.Vector2[] = [];
  for (const [r, y] of FUSELAGE) fuselageOutline.push(new THREE.Vector2(r, y));
  for (const [r, y] of [...FUSELAGE].reverse()) fuselageOutline.push(new THREE.Vector2(-r, y));
  shapes.push(new THREE.Shape(fuselageOutline));
  for (const side of [1, -1]) {
    for (const outline of [WING_OUTLINE, STAB_OUTLINE]) shapes.push(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(side * x, y))));
  }
  const g = new THREE.ShapeGeometry(shapes);
  g.deleteAttribute("uv");
  return g;
}
