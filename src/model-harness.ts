// Development-only page (model.html): draws the aircraft models from a three-quarter angle, one tile per airline, to judge
// their shape and colours without the map.
import * as THREE from "three";
import { buildAircraft, buildGear, buildShadow, groundClearance } from "./aircraft-model";
import { specFor } from "./aircraft-types";
import { liveryFor } from "./airlines";

THREE.ColorManagement.enabled = false;
const canvas = document.getElementById("c") as HTMLCanvasElement;
const params = new URLSearchParams(location.search);
const W = 1600, H = 1000, COLS = 4;
canvas.width = W;
canvas.height = H;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setScissorTest(true);
renderer.setClearColor(0xe8dcc3);

const scene = new THREE.Scene();
// Recent three.js versions scale light intensity by 1/pi, so these are about 3x what older code used.
scene.add(new THREE.HemisphereLight(0xffffff, 0xb9a98c, 1.55));
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.position.set(-0.45, -0.55, 0.75);
scene.add(sun);

// [callsign (picks the livery), aircraft type code, caption]
const names: [string, string, string][] = [
  ["AAL1", "A321", "A321"], ["UAL1", "B738", "737-800"], ["DAL1", "A319", "A319"], ["SWA1", "B38M", "737 MAX 8"], ["JBU1", "BCS3", "A220-300"], ["ASA1", "B752", "757-200"],
  ["AAL1", "E75L", "Embraer 175"], ["XXX1", "CRJ9", "CRJ-900"], ["JIA1", "E45X", "ERJ-145"], ["XXX1", "F2TH", "Falcon 2000"], ["XXX1", "DH8D", "Dash 8 Q400"], ["XXX1", "BE35", "Bonanza"],
  ["UAL1", "B77W", "777-300ER"], ["XXX1", "EC35", "EC135 helicopter"], ["DAL1", "A333", "A330-300"], ["XXX1", "B744", "747-400"],
];
const camera = new THREE.PerspectiveCamera(32, 1, 1, 1000);
camera.up.set(0, 0, 1);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshBasicMaterial({ color: 0xc9cdd2 }));
ground.position.z = -3.2;
scene.add(ground);
const shadowMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthFunc: THREE.LessDepth, polygonOffset: true, polygonOffsetFactor: -2 });

const ROWS = Math.ceil(names.length / COLS);
const tileW = Math.floor(W / COLS), tileH = Math.floor(H / ROWS);
names.forEach(([callsign, type], i) => {
  const spec = specFor(type);
  const mesh = new THREE.Mesh(buildAircraft(liveryFor(callsign), spec), new THREE.MeshPhongMaterial({ vertexColors: true, side: THREE.DoubleSide, shininess: 55, specular: new THREE.Color(0x3b3d40) }));
  mesh.rotation.z = -0.55;
  const shadow = new THREE.Mesh(buildShadow(spec), shadowMaterial);
  shadow.rotation.z = -0.55;
  ground.position.z = -groundClearance(spec) - 0.02; // the wheels rest on the ground
  shadow.position.z = ground.position.z + 0.05;
  const gearGeometry = buildGear(spec);
  const gearMesh = gearGeometry && new THREE.Mesh(gearGeometry, mesh.material);
  if (gearMesh) mesh.add(gearMesh);
  scene.add(mesh, shadow);
  const col = i % COLS, row = Math.floor(i / COLS);
  renderer.setViewport(col * tileW, H - (row + 1) * tileH, tileW, tileH);
  renderer.setScissor(col * tileW, H - (row + 1) * tileH, tileW, tileH);
  camera.aspect = tileW / tileH;
  const d = Math.max(spec.length, spec.span) * 1.45;
  camera.position.set(d * 0.55, -d * 0.78, d * 0.5);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  scene.remove(mesh, shadow);
  mesh.geometry.dispose();
});
document.title = "ready";
