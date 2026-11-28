import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/webview",
  base: "./",
  publicDir: false,
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src/webview/", import.meta.url)) },
  },
  build: {
    outDir: "../../dist/webview",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        entryFileNames: "webview.js",
        assetFileNames: "webview[extname]",
        codeSplitting: false,
      },
    },
  },
});
