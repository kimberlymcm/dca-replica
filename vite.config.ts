import { defineConfig } from "vite";

// adsb.fi sends no CORS headers, so the browser can't call it directly.
// Dev and preview proxy /api/adsb; production needs an equivalent serverless proxy.
const adsb = {
  "/api/adsb": {
    target: "https://opendata.adsb.fi",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/adsb/, "/api"),
  },
};

export default defineConfig({
  server: { proxy: adsb },
  preview: { proxy: adsb },
});
