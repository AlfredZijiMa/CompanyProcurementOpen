import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, "..", ["FACET_", "VITE_"]);
  return {
    plugins: [react()],
    build: {
      rollupOptions: {
        output: {
          // Keep the shared catalog and runtime cached across page changes.
          manualChunks(id) {
            if (id.includes("/backend/app/locales/")) return "translations";
            if (id.includes("/node_modules/opencc-js/")) return "opencc";
            if (/\/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom)\//.test(id)) {
              return "react";
            }
          },
        },
      },
    },
    server: {
      host: "127.0.0.1",
      port: Number(env.VITE_PORT || 5173),
      strictPort: true,
      proxy: {
        "/api": { target: `http://127.0.0.1:${env.FACET_API_PORT || 5000}` },
      },
    },
  };
});
