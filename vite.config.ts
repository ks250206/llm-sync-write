import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
import { writingApi } from "./server/bridge.mjs";

export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: "local-writing-api",
      configureServer(server) {
        server.middlewares.use(writingApi);
      },
      configurePreviewServer(server) {
        server.middlewares.use(writingApi);
      },
    },
  ],
  server: { host: "127.0.0.1", port: 3000, strictPort: true },
  preview: { host: "127.0.0.1", port: 3000, strictPort: true },
});
