import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
  server: {
    // `npm run dev` runs the Worker (wrangler dev) on 8787 alongside Vite.
    proxy: { "/api": "http://localhost:8787" },
  },
});
