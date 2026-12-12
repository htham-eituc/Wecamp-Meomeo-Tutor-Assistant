import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { fileURLToPath } from "node:url";

const frontendRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, frontendRoot, "");
  const serverOrigin = env.VITE_SERVER_ORIGIN;

  if (!serverOrigin) {
    throw new Error("Missing required environment variable: VITE_SERVER_ORIGIN");
  }

  return {
    plugins: [react()],
    server: {
      proxy: {
        "/health": {
          target: serverOrigin,
          changeOrigin: true,
        },
      },
    },
  };
});
