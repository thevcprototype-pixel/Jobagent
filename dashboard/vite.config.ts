import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig(({ mode }) => {
  // Read env from the repo root first, then the dashboard dir (dashboard wins).
  const env = {
    ...loadEnv(mode, path.resolve(__dirname, ".."), ""),
    ...loadEnv(mode, __dirname, ""),
  };

  const serverPort = Number(env.SERVER_PORT || env.PORT || 3001);
  const dashboardPort = Number(env.DASHBOARD_PORT || 5173);
  const apiTarget = env.VITE_API_URL || `http://localhost:${serverPort}`;

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      port: dashboardPort,
      strictPort: false,
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: true,
        },
        "/storage": {
          target: apiTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
