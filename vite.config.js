import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const stripSourceFileRedirect = {
  name: "strip-source-file-redirect",
  apply: "build",
  transformIndexHtml(html) {
    return html.replace(/\s*<script id="source-file-redirect">[\s\S]*?<\/script>/, "");
  },
};

export default defineConfig({
  base: "./",
  plugins: [stripSourceFileRedirect, viteSingleFile()],
  build: {
    target: "es2020",
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
  },
});
