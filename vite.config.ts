import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwind()],
  build: {
    assetsInlineLimit: (path) => (path.endsWith(".woff2") ? false : undefined),
    rolldownOptions: {
      input: {
        main: "index.html",
        pointer: "pointer.html",
        splash: "splash.html",
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "three-core", test: /three.core.js/ },
            { name: "react-dom", test: /node_modules[\\/]react-dom[\\/]/ },
          ],
        },
      },
    },
  },
  server: { watch: { ignored: ["**/src-tauri/**"] } },
});
