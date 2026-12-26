// Builds the author's screens for a mod's page, with T3 Code's own parts around them. build.mjs copies this into T3 Code's
// checkout, apps/web, and runs it there.
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";
import { tailwindPlugins } from "./vite/tailwind";

const src = join(import.meta.dirname, "src"), ours = join(src, "openbot-mod/page"), t3 = (name: string) => join(ours, "t3", name);
/** What asks T3 Code's server or window, which a mod's page doesn't have. The names are T3 Code's files. */
const EVERYWHERE: Record<string, string> = {
  "hooks/useTheme.ts": t3("useTheme.ts"),
  "../../../packages/shared/src/favicon.ts": t3("favicon.ts"),
  "components/chat/MarkdownThreadLink.tsx": t3("MarkdownThreadLink.tsx"),
  "components/chat/ExpandedImageDialog.tsx": t3("ExpandedImageDialog.tsx"),
};
/** Only where the author's own files ask for it. */
const FOR_THE_AUTHOR: Record<string, string> = {
  "state/entities.ts": t3("threads.ts"),
  "state/environments.ts": t3("threads.ts"),
  "state/queries.ts": t3("threads.ts"),
  "openbot/loadOpenBotEmbed.ts": t3("loadOpenBotEmbed.ts"),
  "openbot/OpenBotSettings.tsx": t3("OpenBotSettings.tsx"),
  "openbot/useBotsInThreads.ts": t3("useBotsInThreads.ts"),
  "openbot/OpenBotVoice.tsx": t3("OpenBotVoice.tsx"),
};
const used = new Set<string>();
const forAMod: Plugin = {
  name: "openbot-mod-t3",
  enforce: "pre",
  buildStart() {
    // A new version of T3 Code or of the author's files that moves one of them must not go unnoticed.
    for (const name of [...Object.keys(EVERYWHERE), ...Object.keys(FOR_THE_AUTHOR)]) if (!existsSync(join(src, name))) this.error(`${name} is gone. The mod stands in for it: look at mods/openbot/pages.config.ts`);
  },
  async resolveId(id, importer, options) {
    if (!importer || importer.startsWith(join(ours, "t3"))) return null;
    const found = await this.resolve(id, importer, { ...options, skipSelf: true });
    if (!found) return null;
    const name = relative(src, found.id.split("?")[0]!), instead = EVERYWHERE[name] ?? (importer.startsWith(join(src, "openbot/")) ? FOR_THE_AUTHOR[name] : undefined);
    if (instead) used.add(name);
    return instead ?? found;
  },
};

/** The author reads a mail's frame from outside. One word in his file gives him a frame that answers. */
const mailFrame: Plugin = {
  name: "openbot-mod-mail-frame",
  enforce: "pre",
  transform(code, id) {
    if (!id.endsWith("/src/openbot/OpenBotMailReader.tsx")) return null;
    if (code.split("<iframe").length !== 2) this.error("OpenBotMailReader has another frame than before. Look at mods/openbot/src/page/t3/MailFrame.tsx");
    return `import { MailFrame } from "${t3("MailFrame.tsx")}";\n${code.replace("<iframe", "<MailFrame")}`;
  },
};

export default defineConfig({
  root: import.meta.dirname,
  base: "./",
  publicDir: false,
  plugins: [
    forAMod,
    mailFrame,
    import("@generaltranslation/compiler").then(({ vite }) => vite()),
    react({ compiler: true }),
    tailwindPlugins(false),
  ],
  assetsInclude: ["**/*.wasm"],
  resolve: { tsconfigPaths: true },
  define: {
    "import.meta.env.VITE_WS_URL": '""', "import.meta.env.VITE_HTTP_URL": '""', "import.meta.env.APP_VERSION": '"0.0.0"',
  },
  build: {
    outDir: process.env.OUT!, emptyOutDir: false, target: "chrome111", sourcemap: false, cssCodeSplit: false, modulePreload: false,
    rollupOptions: { input: { main: join(ours, "main.ts") }, output: { format: "es", entryFileNames: "app/[name].js", chunkFileNames: "app/[name]-[hash].js", assetFileNames: (asset) => (asset.names?.some((name) => name.endsWith(".css")) ? "app.css" : "app/[name]-[hash][extname]") } },
  },
});
