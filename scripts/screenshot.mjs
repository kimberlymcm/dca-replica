// Screenshots the running dev server in headless Chromium (a visible page, so MapLibre actually renders).
// Usage: [DPR=3 CLIP=x,y,w,h] node scripts/screenshot.mjs <out.png> [zoomSteps]   (zoomSteps: mouse-wheel notches in, default 0)
import { chromium } from "playwright";

const [out = "screenshot.png", zoomSteps = "0"] = process.argv.slice(2);
const url = process.env.URL ?? "http://localhost:5173/";

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 800 }, deviceScaleFactor: Number(process.env.DPR ?? 1) });
page.on("console", (m) => ["error", "warning"].includes(m.type()) && console.log(`[${m.type()}]`, m.text()));
page.on("pageerror", (e) => console.log("[pageerror]", e.message));
await page.goto(url);
await page.waitForFunction(() => document.querySelector(".maplibregl-canvas"), null, { timeout: 15000 });
await page.waitForFunction(() => document.querySelector("#wx")?.textContent && document.querySelector("#metro")?.textContent, null, { timeout: 15000 });
for (let i = 0; i < Number(zoomSteps); i++) {
  await page.mouse.move(670, 400);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(300);
}
await page.waitForTimeout(4000); // tiles settle
// CLIP="x,y,width,height" crops to a region (pair with DPR=3 to inspect small details).
const clip = process.env.CLIP && Object.fromEntries(process.env.CLIP.split(",").map((v, i) => [["x", "y", "width", "height"][i], Number(v)]));
await page.screenshot({ path: out, ...(clip ? { clip } : {}) });
await browser.close();
