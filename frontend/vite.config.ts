import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [react(), tailwind()],
  worker: { format: "es" },
  build: {
    target: "safari16",
    rollupOptions: { external: ["/wails/runtime.js"] },
  },
});
