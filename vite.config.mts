import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const projectId = env.VITE_FIREBASE_PROJECT_ID || "gta6-benchmark";

  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      // Same-origin /api/* like production (Hosting rewrites), routed to the Functions emulator.
      proxy: {
        "/api": {
          target: "http://127.0.0.1:5001",
          rewrite: (path) => path.replace(/^\/api\//, `/${projectId}/us-central1/`),
        },
      },
    },
  };
});
