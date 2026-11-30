import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const page = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  // Relative paths so the built site works from any folder (e.g. Hostinger public_html)
  base: "./",
  build: {
    rollupOptions: {
      // The website (index.html) and the admin page (admin/index.html → /admin/)
      input: { main: page("./index.html"), admin: page("./admin/index.html") },
    },
  },
});
