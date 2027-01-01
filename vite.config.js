import {defineConfig} from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  // Let the bundler derive shared chunks from the actual entry graph. A
  // blanket vendor split pulled the entire rich text editor into the calendar.
  build: {
    chunkSizeWarningLimit: 600,
    manifest: true,
  },
  plugins: [
    react(),
    tailwindcss(),
  ],
  test: {
    environment: "node",
    include: ["src/**/*.test.js"],
  },
});
