import type { Map } from "maplibre-gl";

// A bank of cloud around the airport, like Tiny SFO's: clear over the airport, fading to white cloud with a ragged
// edge beyond it. Drawn as a screen overlay positioned on the airport every time the map moves.

const FOG_CENTRE = { lat: 38.8505, lon: -77.0395 };
/** Half-width and half-height of the clear area, in metres. */
const CLEAR_RX_M = 3500;
const CLEAR_RY_M = 4400;
/** Where the cloud is fully opaque, as a multiple of the clear size. */
const FADE_TO = 1.3;

export function addFog(map: Map) {
  const fog = document.getElementById("fog")!;

  function update() {
    const metresPerPx = (78271.517 * Math.cos((FOG_CENTRE.lat * Math.PI) / 180)) / 2 ** map.getZoom();
    const { x, y } = map.project([FOG_CENTRE.lon, FOG_CENTRE.lat]);
    // Tilting the map flattens the ground vertically on screen.
    const flatten = Math.max(0.35, Math.cos((map.getPitch() * Math.PI) / 180));
    const rx = (CLEAR_RX_M * FADE_TO) / metresPerPx;
    const ry = (CLEAR_RY_M * FADE_TO * flatten) / metresPerPx;
    const { clientWidth: w, clientHeight: h } = map.getContainer();

    // Nothing to draw once the clear area fills the whole view.
    const clearL = x - rx / FADE_TO;
    const clearR = x + rx / FADE_TO;
    const clearT = y - ry / FADE_TO;
    const clearB = y + ry / FADE_TO;
    fog.hidden = clearL < -w * 0.1 && clearR > w * 1.1 && clearT < -h * 0.1 && clearB > h * 1.1;
    if (fog.hidden) return;

    fog.style.setProperty("--cx", `${x}px`);
    fog.style.setProperty("--cy", `${y}px`);
    fog.style.setProperty("--rx", `${rx}px`);
    fog.style.setProperty("--ry", `${ry}px`);
  }

  map.on("move", update);
  map.on("resize", update);
  update();
}
