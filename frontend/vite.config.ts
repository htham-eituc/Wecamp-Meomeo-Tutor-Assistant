import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/health": {
        target: "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
});