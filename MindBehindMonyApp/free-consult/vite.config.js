import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Free consultation website (free-consult.axamp.com): the connect form only.
export default defineConfig({
  plugins: [react()],
  // Relative paths so the built site works from any folder (e.g. Hostinger public_html)
  base: "./",
  server: { port: 5174 },
});
