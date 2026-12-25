import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import dts from "vite-plugin-dts";

const page = (file: string) => fileURLToPath(new URL(file, import.meta.url));

// https://vitejs.dev/config/
export default defineConfig({
  // two pages: the app, and the embedded map other sites put in an iframe (src/embed, packages/map3d)
  build: { rollupOptions: { input: { main: page("./index.html"), embed: page("./embed.html") } } },
  plugins: [
    {
      // the Legacy project (public/data/legacy.json, served as a static file): `virtual:local-start` is where it is
      name: "legacy-project",
      resolveId: (id) => (id === "virtual:local-start" ? "\0virtual:local-start" : undefined),
      async load(id) {
        if (id !== "\0virtual:local-start") return;
        try {
          const file = page("./public/data/legacy.json");
          this.addWatchFile(file);
          const { buildings } = JSON.parse(await readFile(file, "utf8")) as { buildings: { footprint?: number[][]; parts?: { footprint: number[][] }[] }[] };
          const pts = buildings.flatMap((b) => (b.parts ?? [b as { footprint: number[][] }]).flatMap((p) => p.footprint));
          const lngs = pts.map((p) => p[0]);
          const lats = pts.map((p) => p[1]);
          const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2;
          return `export default ${JSON.stringify({ lat: +mid(lats).toFixed(6), lng: +mid(lngs).toFixed(6) })}`;
        } catch {
          return "export default null";
        }
      },
    },
    dts({
      insertTypesEntry: true,
      exclude: ["src/**/*.test.ts"],
    }),
    react({
      jsxImportSource: "@emotion/react",
      babel: {
        plugins: ["@emotion/babel-plugin"],
      },
    }),
  ],
  resolve: {
    alias: [{ find: "@", replacement: "/src" }],
  },
});
