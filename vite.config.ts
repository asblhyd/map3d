import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import dts from "vite-plugin-dts";

const page = (file: string) => fileURLToPath(new URL(file, import.meta.url));
let isBuild = false;

// https://vitejs.dev/config/
export default defineConfig({
  // two pages: the app, and the embedded map other sites put in an iframe (src/embed, packages/map3d)
  build: { rollupOptions: { input: { main: page("./index.html"), embed: page("./embed.html") } } },
  plugins: [
    {
      // local/buildings.json (gitignored) is served by the dev server only: it is not in public/, so a build never contains it
      name: "local-buildings",
      configResolved(c) {
        isBuild = c.command === "build";
      },
      configureServer(server) {
        server.middlewares.use("/__local/buildings.json", async (_req, res) => {
          try {
            const body = await readFile(page("./local/buildings.json"));
            res.setHeader("content-type", "application/json");
            res.setHeader("cache-control", "no-store");
            res.end(body);
          } catch {
            res.statusCode = 404;
            res.end();
          }
        });
      },
      // `virtual:local-start`: where the local buildings are (the app opens there), null in a build or without the file
      resolveId: (id) => (id === "virtual:local-start" ? "\0virtual:local-start" : undefined),
      async load(id) {
        if (id !== "\0virtual:local-start") return;
        if (isBuild) return "export default null";
        try {
          const file = page("./local/buildings.json");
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
