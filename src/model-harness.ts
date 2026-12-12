// Development-only page (model.html): draws the aircraft models from a three-quarter angle, one tile per airline, to judge
// their shape and colours without the map.
import * as THREE from "three";
import { buildAircraft, buildShadow } from "./aircraft-model";
import { liveryFor } from "./airlines";

THREE.ColorManagement.enabled = false;
const canvas = document.getElementById("c") as HTMLCanvasElement;
const params = new URLSearchParams(location.search);
const W = 1500, H = 760, COLS = 6;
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

const names: [string, string][] = [["AAL1", "American"], ["UAL1", "United"], ["DAL1", "Delta"], ["SWA1", "Southwest"], ["JBU1", "JetBlue"], ["ASA1", "Alaska"], ["NKS1", "Spirit"], ["FFT1", "Frontier"], ["XXX1", "neutral / regional"], ["FDX1", "FedEx"], ["AAL1", "American, from above"], ["UAL1", "United, side view"]];
const camera = new THREE.PerspectiveCamera(32, 1, 1, 400);
camera.up.set(0, 0, 1);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: 0xc9cdd2 }));
ground.position.z = -3.2;
scene.add(ground);
const shadowMaterial = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthFunc: THREE.LessDepth, polygonOffset: true, polygonOffsetFactor: -2 });
const shadow = new THREE.Mesh(buildShadow(), shadowMaterial);
shadow.position.z = -3.15;
scene.add(shadow);

const tileW = Math.floor(W / COLS), tileH = Math.floor(H / 2);
names.forEach(([callsign], i) => {
  const mesh = new THREE.Mesh(buildAircraft(liveryFor(callsign)), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  mesh.rotation.z = -0.5;
  shadow.rotation.z = -0.5;
  scene.add(mesh);
  const col = i % COLS, row = Math.floor(i / COLS);
  renderer.setViewport(col * tileW, H - (row + 1) * tileH, tileW, tileH);
  renderer.setScissor(col * tileW, H - (row + 1) * tileH, tileW, tileH);
  camera.aspect = tileW / tileH;
  if (i === 10) camera.position.set(0, 0, 105); // straight down
  else if (i === 11) camera.position.set(0, -95, 3);
  else camera.position.set(52, -72, 46);
  if (i === 10) camera.up.set(0, 1, 0); else camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  scene.remove(mesh);
});
document.title = "ready";
