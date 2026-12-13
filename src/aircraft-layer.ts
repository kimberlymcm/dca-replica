import * as THREE from "three";
import maplibregl, { type CustomLayerInterface, type Map } from "maplibre-gl";
import { buildAircraft, buildGear, buildShadow, groundClearance, lightPoints } from "./aircraft-model";
import type { Livery } from "./airlines";
import type { AircraftSpec } from "./aircraft-types";

// Draws the aircraft as 3D models inside the map, using three.js through MapLibre's custom-layer hook. The planes share the
// map's depth buffer, so a terminal building can hide a plane behind it.
//
// Positions are kept in metres relative to a point on the airport rather than in the map's own units (which are fractions of
// the world): the GPU works in 32-bit floats, and world fractions are too coarse to place a plane to the metre.

const ORIGIN = { lng: -77.0395, lat: 38.8505 };
THREE.ColorManagement.enabled = false;

/** Where a plane is, and which way it points. */
export interface AircraftState {
  lng: number;
  lat: number;
  /** Height above the ground (m). */
  altM: number;
  /** Compass heading of the nose, in degrees. */
  heading: number;
  /** Nose-up angle in degrees. */
  pitch: number;
  /** Size multiplier, so planes stay visible when the map is zoomed out. */
  scale: number;
  /** Whether the landing gear is down. */
  gear: boolean;
}

interface Entry {
  body: THREE.Mesh;
  shadow: THREE.Mesh;
  /** The landing gear, a child of the body, and how high the body rides above the ground on it (m). */
  gear: THREE.Mesh | null;
  clearance: number;
  /** Position in the local frame (m) and its last position on screen (px). */
  local: THREE.Vector3;
  screen: { x: number; y: number } | null;
  /** Navigation lights in the model's own axes, and where they were on screen at the last draw (only worked out at night). */
  lightOffsets: THREE.Vector3[];
  lights: ({ x: number; y: number } | null)[];
}

export class AircraftLayer implements CustomLayerInterface {
  readonly id = "aircraft";
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  /** Called after every draw, once each plane's screen position is up to date. */
  onDraw: (() => void) | null = null;

  private map!: Map;
  private renderer!: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly entries = new globalThis.Map<string, Entry>();
  private readonly geometries = new globalThis.Map<string, THREE.BufferGeometry>();
  // A little gloss, so fuselages and wings catch the light.
  private readonly bodyMaterial = new THREE.MeshPhongMaterial({ vertexColors: true, side: THREE.DoubleSide, shininess: 55, specular: new THREE.Color(0x3b3d40) });
  private readonly gearGeometries = new globalThis.Map<string, THREE.BufferGeometry | null>();
  private hemisphere!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  /** How dark it is (0 day, 1 night); the aircraft are lit up and show their lights at night. */
  private night = 0;
  private readonly shadowGeometries = new globalThis.Map<string, THREE.BufferGeometry>();
  private readonly origin = maplibregl.MercatorCoordinate.fromLngLat([ORIGIN.lng, ORIGIN.lat], 0);
  private readonly unit = this.origin.meterInMercatorCoordinateUnits();

  constructor() {
    // Recent three.js versions scale light intensity by 1/pi, hence the larger numbers.
    this.hemisphere = new THREE.HemisphereLight(0xffffff, 0xb9a98c, 1.55);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.position.set(-0.45, -0.55, 0.75); // from the south-west and above, in the local frame (x east, y north, z up)
    this.scene.add(this.hemisphere, this.sun);
  }

  onAdd(map: Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.autoClear = false; // the map has already drawn
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: { defaultProjectionData: { mainMatrix: ArrayLike<number> } }) {
    // World -> clip (the map's own `mainMatrix`, which takes the 0..1 world coordinates), after local metres -> world (move to the
    // origin, scale by the metre size; y flips because the map's y grows southwards).
    const toWorld = new THREE.Matrix4().makeTranslation(this.origin.x, this.origin.y, 0).scale(new THREE.Vector3(this.unit, -this.unit, this.unit));
    this.camera.projectionMatrix = new THREE.Matrix4().fromArray(Array.from(args.defaultProjectionData.mainMatrix)).multiply(toWorld);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // Where each plane ended up on screen, for labels and for clicking.
    const canvas = this.map.getCanvas();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const v = new THREE.Vector4();
    for (const e of this.entries.values()) {
      v.set(e.local.x, e.local.y, e.local.z, 1).applyMatrix4(this.camera.projectionMatrix);
      e.screen = v.w > 0 ? { x: ((v.x / v.w + 1) / 2) * w, y: ((1 - v.y / v.w) / 2) * h } : null;
      if (this.night > 0.4) {
        e.lights = e.lightOffsets.map((offset) => {
          const at = offset.clone().multiply(e.body.scale).applyQuaternion(e.body.quaternion).add(e.local);
          const p = new THREE.Vector4(at.x, at.y, at.z, 1).applyMatrix4(this.camera.projectionMatrix);
          return p.w > 0 ? { x: ((p.x / p.w + 1) / 2) * w, y: ((1 - p.y / p.w) / 2) * h } : null;
        });
      }
    }
    this.onDraw?.();
  }

  /** Add an aircraft. Those of one type and livery (`liveryKey`) share a single model. */
  add(id: string, livery: Livery, liveryKey: string, spec: AircraftSpec) {
    if (this.entries.has(id)) return;
    const key = `${liveryKey}/${spec.id}`;
    let geometry = this.geometries.get(key);
    if (!geometry) this.geometries.set(key, (geometry = buildAircraft(livery, spec)));
    const body = new THREE.Mesh(geometry, this.bodyMaterial);
    body.rotation.order = "ZYX"; // heading first, then nose-up pitch about the wing axis
    let silhouette = this.shadowGeometries.get(spec.id);
    if (!silhouette) this.shadowGeometries.set(spec.id, (silhouette = buildShadow(spec)));
    const shadow = new THREE.Mesh(
      silhouette,
      // Strict depth test: the shadow's overlapping parts sit at one height, so only the first draws and they do not darken twice.
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthFunc: THREE.LessDepth, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    this.scene.add(body, shadow);
    let gearGeometry = this.gearGeometries.get(spec.id);
    if (gearGeometry === undefined) this.gearGeometries.set(spec.id, (gearGeometry = buildGear(spec)));
    const gear = gearGeometry ? new THREE.Mesh(gearGeometry, this.bodyMaterial) : null;
    if (gear) body.add(gear);
    const lp = lightPoints(spec);
    const lightOffsets = [lp.left, lp.right, lp.tail].map((p) => new THREE.Vector3(...p));
    this.entries.set(id, { body, shadow, gear, clearance: groundClearance(spec), local: new THREE.Vector3(), screen: null, lightOffsets, lights: [] });
  }

  update(id: string, s: AircraftState) {
    const e = this.entries.get(id);
    if (!e) return;
    const mc = maplibregl.MercatorCoordinate.fromLngLat([s.lng, s.lat], 0);
    // The body rides on its landing gear, so its axis is `clearance` above the ground even when parked.
    e.local.set((mc.x - this.origin.x) / this.unit, -(mc.y - this.origin.y) / this.unit, s.altM + e.clearance * s.scale);
    if (e.gear) e.gear.visible = s.gear;
    const heading = (-s.heading * Math.PI) / 180;
    e.body.position.copy(e.local);
    e.body.rotation.set((s.pitch * Math.PI) / 180, 0, heading);
    e.body.scale.setScalar(s.scale);
    // The shadow stays on the ground, trailing away from the sun as the plane climbs, and fades out with height.
    e.shadow.position.set(e.local.x + s.altM * 0.35, e.local.y + s.altM * 0.42, 0.15);
    e.shadow.rotation.set(0, 0, heading);
    e.shadow.scale.setScalar(s.scale);
    (e.shadow.material as THREE.MeshBasicMaterial).opacity = 0.3 * Math.max(0, 1 - s.altM / 450);
  }

  remove(id: string) {
    const e = this.entries.get(id);
    if (!e) return;
    this.scene.remove(e.body, e.shadow);
    (e.shadow.material as THREE.Material).dispose();
    this.entries.delete(id);
  }

  /** Light the aircraft up for the dark: brighter ambient light (the sun's is gone), and the lights projected on screen. */
  setNight(night: number) {
    this.night = night;
    this.hemisphere.intensity = 1.55 * (1 + 1.1 * night);
    this.sun.intensity = 2.5 * (1 - 0.85 * night);
  }

  /** Where a plane's left, right and tail lights are on screen, as of the last draw (empty by day). */
  lightScreens(id: string): ({ x: number; y: number } | null)[] {
    return this.entries.get(id)?.lights ?? [];
  }

  /** Where a plane is on screen (px from the top-left of the map), as of the last draw. */
  screenPosition(id: string): { x: number; y: number } | null {
    return this.entries.get(id)?.screen ?? null;
  }

  /** Ask the map to draw again (the planes move every frame). */
  repaint() {
    this.map?.triggerRepaint();
  }
}
