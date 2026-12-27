import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "localhost",
    port: 15173,
    strictPort: true,
    cors: false,
    // Preserve the browser's Origin. The local API must explicitly trust the site.
    proxy: { "/api/": "http://127.0.0.1:18281" },
  },
});
