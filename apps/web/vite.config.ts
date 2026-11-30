import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Relative base so the build works from `mpui ui`, any static host or a subpath.
  base: "./",
  server: {
    port: 5173,
  },
  build: {
    outDir: "dist",
  },
});
