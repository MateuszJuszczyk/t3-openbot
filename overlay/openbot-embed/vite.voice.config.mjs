// Bundles OpenBot's voice services for the local connector, which runs them with plain Node.
import { createRequire } from "node:module";
import * as NodePath from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = NodePath.join(NodePath.dirname(fileURLToPath(import.meta.url)), "..");
const openbotRoot = NodePath.join(repoRoot, ".openbot-src");
const appRoot = NodePath.join(openbotRoot, "src");
const embedSrc = NodePath.join(openbotRoot, "apps/browser-extension/src/t3-openbot-embed");
const { defineConfig } = createRequire(NodePath.join(openbotRoot, "package.json"))("vite");

export default defineConfig({
  configFile: false,
  root: openbotRoot,
  cacheDir: NodePath.join(openbotRoot, "node_modules/.vite-t3-openbot-voice"),
  publicDir: false,
  resolve: { alias: { "@openbot-app": appRoot } },
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: "node22",
    outDir: NodePath.join(repoRoot, "openbot-embed/dist-voice"),
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: {
        "voice-service": NodePath.join(embedSrc, "voice-service.ts"),
      },
      output: { format: "es", entryFileNames: "[name].mjs", inlineDynamicImports: true },
    },
  },
});
