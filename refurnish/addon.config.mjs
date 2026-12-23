// Bundles only the OpenBot code; everything borrowed comes from refurnish through the bridge.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { FACTORIES, standIn } from "./shared.mjs";

const BRIDGE = "./openbot-bridge.js";
const src = resolve("src");
const shared = JSON.parse(readFileSync(".refurnish/shared.json", "utf8"));
const modules = new Set([...shared.map(({ module }) => module), ...Object.keys(FACTORIES)]);
const byPath = new Map(
  [...modules].filter((id) => id.startsWith("~/")).map((id) => [resolve(src, id.slice(2)), id]),
);

export default defineConfig({
  publicDir: false,
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [
    {
      name: "refurnish:borrow",
      enforce: "pre",
      resolveId(id, importer) {
        if (id === BRIDGE) return { id, external: true };
        if (id.endsWith(".css")) return "\0no-styles";
        if (modules.has(id)) return `\0borrowed:${id}`;
        // The "~" alias has already made some of them absolute.
        if (!/^[./]/.test(id) || !importer || importer.startsWith("\0")) return null;
        const module = byPath.get(resolve(dirname(importer), id).replace(/\.tsx?$/, ""));
        return module ? `\0borrowed:${module}` : null;
      },
      load(id) {
        if (id === "\0no-styles") return "";
        return id.startsWith("\0borrowed:") ? standIn(id.slice(10), shared, BRIDGE) : null;
      },
    },
    import("@generaltranslation/compiler").then(({ vite }) => vite()),
    react({ compiler: true }),
  ],
  resolve: { tsconfigPaths: true, alias: { "~": src } },
  oxc: { target: ["chrome111", "edge111", "firefox114", "safari16.4", "ios16.4"] },
  build: {
    outDir: ".refurnish/addon",
    rolldownOptions: {
      input: ".refurnish/addon.tsx",
      preserveEntrySignatures: "strict",
      output: { entryFileNames: "openbot-addon.js", codeSplitting: false },
    },
  },
});
