// The author's build of OpenBot's client, with one module changed: the connection goes through the mod's server part.
// PART=client writes openbot-embed.mjs for the pages, PART=server the mod's server.js for Node.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import author from "./openbot-embed/vite.embed.config.mjs";

const root = import.meta.dirname, src = join(root, ".openbot-src/apps/browser-extension/src");
// build.mjs copies it there, where OpenBot's own packages are found.
const connection = join(src, "t3-openbot-mod"), real = join(src, "host-connection.ts");
const isServer = process.env.PART === "server";

const sharedConnection = {
  name: "openbot-mod-connection",
  enforce: "pre",
  async resolveId(id, importer, options) {
    if (id === "@openbot-ext/host-connection?real") return `${real}?real`;
    if (!/(^|\/)host-connection$/.test(id)) return null;
    const found = await this.resolve(id, importer, { ...options, skipSelf: true });
    return found?.id === real ? join(connection, "tunnel.ts") : found;
  },
};

/** T3 Code's own packages, which aren't installed beside OpenBot's. */
const t3Packages = {
  name: "openbot-mod-t3-packages",
  enforce: "pre",
  resolveId(id) {
    const [, name, part] = /^@t3tools\/([\w-]+)(\/.+)?$/.exec(id) ?? [];
    if (!name) return null;
    const folder = join(root, "packages", name), entry = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).exports[`.${part ?? ""}`];
    return join(folder, typeof entry === "string" ? entry : (entry.default ?? entry.import ?? entry.types));
  },
};

/** Screens and voice the server part never shows, and what they bring needs a browser. */
const withoutScreens = {
  name: "openbot-mod-without-screens",
  enforce: "pre",
  resolveId: (id) => (/^\.\/(email|dashboard|market)-features$/.test(id) ? `\0${id}` : /^\.\/voice-desktop$/.test(id) ? "\0voice-desktop" : null),
  load(id) {
    if (id === "\0voice-desktop") return "export class VoiceDesktop { onHostEvent = () => () => {}; handleEvent() {} connectionLost() {} }";
    const [, name] = /^\0\.\/(\w+)-features$/.exec(id) ?? [];
    return name ? `export const create${name[0].toUpperCase()}${name.slice(1)}Features = () => ({});` : null;
  },
};

export default {
  ...author,
  publicDir: false,
  cacheDir: join(root, `.openbot-src/node_modules/.vite-openbot-mod-${process.env.PART}`),
  resolve: {
    ...author.resolve,
    alias: {
      ...author.resolve.alias,
      "@author": join(root, "apps/web/src/openbot"),
      ...(isServer ? { "@t3tools/contracts": join(connection, "t3-names.ts"), "effect/reactivity": join(connection, "t3-names.ts") } : {}),
    },
    // In Node, Solid's own choice would be the version that draws once and never again.
    ...(isServer ? { conditions: ["browser", "module", "import", "default"] } : {}),
  },
  build: {
    ...author.build,
    outDir: process.env.OUT,
    ...(isServer ? { target: "node24", minify: false, copyPublicDir: false } : {}),
    // The author's build now names its entry and chunks in rollupOptions; the server part is one file.
    rollupOptions: {
      ...author.build.rollupOptions,
      ...(isServer
        ? {
            input: join(connection, "server.ts"),
            output: { format: "es", entryFileNames: "server.js", inlineDynamicImports: true },
            external: [/^node:/],
          }
        : {}),
    },
  },
  // The author's step that writes the styles comes from his own build.
  plugins: [sharedConnection, ...(isServer ? [t3Packages, withoutScreens] : []), ...author.plugins.flat().filter((plugin) => plugin?.name !== "openbot-shadow-dom-css")],
};
