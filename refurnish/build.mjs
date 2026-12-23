#!/usr/bin/env node
// Puts the OpenBot sidebar and chats into your copy of refurnish.
// Usage: node refurnish/build.mjs [--from <refurnish folder>] [--to <new folder>] [--t3code <checkout>]
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadChunks, resolveName } from "./code.mjs";
import { findFactory, matchShared } from "./match.mjs";
import { addExports, patchChunks, PatchError, SLOT_FILES } from "./patch.mjs";
import { bridgeSource, DUMMIES, FACTORIES, readShared, referenceEntry } from "./shared.mjs";
import { missingStyles } from "./styles.mjs";

const here = import.meta.dirname;
const { values } = parseArgs({
  options: {
    from: { type: "string", default: join(homedir(), ".local/share/classic-frontend") },
    to: { type: "string", default: join(homedir(), ".local/share/refurnish-openbot") },
    t3code: { type: "string", default: join(here, "../t3code") },
  },
});
const from = resolve(values.from);
const to = resolve(values.to);
const t3code = resolve(values.t3code);
const web = join(t3code, "apps/web");
const work = join(web, ".refurnish");
const MARKER = ".made-by-t3-openbot";

function stop(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

if (!existsSync(join(web, "dist/assets/vendor/openbot-embed.mjs"))) {
  stop(`No OpenBot build in ${t3code}. Run node setup.mjs first.`);
}
if (!existsSync(join(from, "index.html")) || !existsSync(join(from, "assets"))) {
  stop(`No refurnish in ${from}. Install it first: https://github.com/maria-rcks/refurnish#install`);
}
if (from === to) stop("--to must be a different folder than refurnish's own.");
if (existsSync(to) && !existsSync(join(to, MARKER))) {
  stop(`${to} exists and was not made by this script. Pick another folder with --to.`);
}

function build(config) {
  const PATH = [join(web, "node_modules/.bin"), join(t3code, "node_modules/.bin"), process.env.PATH];
  const result = spawnSync("vp", ["build", "-c", `.refurnish/${config}`], {
    cwd: web,
    encoding: "utf8",
    env: { ...process.env, PATH: PATH.join(delimiter) },
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    const log = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error?.message ?? ""}`;
    stop(`${log.slice(-4000)}\nBuild failed: ${config}`);
  }
}

/** T3 Code's packages are not all direct dependencies, so look in pnpm's store. */
async function dependency(name) {
  const store = join(t3code, "node_modules/.pnpm");
  const folder = readdirSync(store)
    .filter((entry) => entry.startsWith(`${name}@`))
    .sort((left, right) => left.localeCompare(right, "en", { numeric: true }))
    .at(-1);
  if (!folder) stop(`${name} is missing from ${t3code}. Run node setup.mjs again.`);
  const require = createRequire(join(store, folder, "node_modules", name, "package.json"));
  const loaded = await import(pathToFileURL(require.resolve(name)));
  return loaded.default ?? loaded;
}

const exportName = (name) => `openbot_${name.replaceAll("$", "_S_")}`;

async function main() {
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  for (const file of ["addon.tsx", "addon.config.mjs", "reference.config.mjs", "shared.mjs"]) {
    cpSync(join(here, file), join(work, file));
  }

  console.log("1/4 Building T3 Code for comparison");
  const shared = readShared(web, join(work, "addon.tsx"));
  writeFileSync(join(work, "shared.json"), JSON.stringify(shared));
  writeFileSync(join(work, "bridge-entry.ts"), referenceEntry(shared));
  build("reference.config.mjs");

  console.log("2/4 Finding the same pieces in refurnish");
  const { parseSync } = await dependency("oxc-parser");
  const reference = join(work, "reference/assets");
  const ours = loadChunks(reference, parseSync);
  const theirs = loadChunks(join(from, "assets"), parseSync);
  const bridgeFile = Object.keys(ours).find((file) => file.startsWith("bridge-entry-"));
  const wanted = shared.filter(({ name }) => !DUMMIES.has(name) && name !== "createFileRoute");
  const { found, missing } = matchShared({ ours, theirs, bridgeFile, shared: wanted });
  if (missing.length > 0) throw new PatchError(`not found in refurnish: ${missing.join(", ")}`);
  const factories = Object.fromEntries(
    Object.entries(FACTORIES).map(([module, member]) => [module, findFactory(theirs, member)]),
  );
  const patched = patchChunks(theirs);

  console.log("3/4 Building the OpenBot part");
  build("addon.config.mjs");

  console.log("4/4 Putting them together");
  const next = `${to}.new`;
  rmSync(next, { recursive: true, force: true });
  cpSync(from, next, { recursive: true, filter: (path) => path !== join(from, ".classic") });
  const assets = join(next, "assets");
  const needed = {};
  for (const id of [...Object.values(found), ...Object.values(factories)]) {
    const [file, name] = id.split(":");
    (needed[file] ??= new Set()).add(name);
  }
  for (const [file, names] of Object.entries(needed)) {
    patched[file] = addExports(patched[file] ?? theirs[file].source, [...names], exportName);
  }
  Object.assign(patched, SLOT_FILES, {
    "openbot-bridge.js": bridgeSource({ shared, found, factories, exportName }),
  });
  for (const [file, source] of Object.entries(patched)) {
    const { errors } = parseSync(file, source);
    if (errors.length > 0) throw new PatchError(`${file} is broken: ${errors[0].message}`);
    writeFileSync(join(assets, file), source);
  }
  cpSync(join(work, "addon/openbot-addon.js"), join(assets, "openbot-addon.js"));
  cpSync(join(web, "dist/assets/vendor"), join(assets, "vendor"), { recursive: true });
  const openbot = join(web, "src/openbot");
  cpSync(join(openbot, "vendor/openbot-embed-host.css"), join(assets, "openbot-host.css"));
  const code = readdirSync(openbot)
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => readFileSync(join(openbot, file), "utf8"))
    .join("\n");
  writeFileSync(
    join(assets, "openbot-extra.css"),
    missingStyles({
      postcss: await dependency("postcss"),
      reference,
      refurnish: join(from, "assets"),
      code,
    }),
  );
  renameAssets(next);
  writeFileSync(join(next, MARKER), "Made by t3-openbot. Rebuilding replaces this folder.\n");
  rmSync(to, { recursive: true, force: true });
  renameSync(next, to);
}

/** T3 Code caches files by name, so changed code needs a folder name of its own. */
function renameAssets(root) {
  const assets = join(root, "assets");
  const texts = readdirSync(assets).filter((file) => /\.(js|css)$/.test(file));
  const hash = createHash("sha256");
  for (const file of texts.sort()) hash.update(readFileSync(join(assets, file)));
  const folder = `assets-${hash.digest("hex").slice(0, 10)}`;
  for (const file of texts) {
    const source = readFileSync(join(assets, file), "utf8");
    const moved = source
      .replace(/(["'`(])(\/?)assets\/(?=[\w-][^"'`)\s]*["'`)])/g, `$1$2${folder}/`)
      .replaceAll("split(`/assets/`,1)", `split(\`/${folder}/\`,1)`);
    if (moved !== source) writeFileSync(join(assets, file), moved);
  }
  for (const file of readdirSync(root).filter((name) => name.endsWith(".html"))) {
    const source = readFileSync(join(root, file), "utf8");
    writeFileSync(join(root, file), source.replaceAll("/assets/", `/${folder}/`));
  }
  renameSync(assets, join(root, folder));
}

try {
  await main();
} catch (error) {
  if (!(error instanceof PatchError)) throw error;
  stop(`This refurnish version changed too much for this script: ${error.message}
Nothing was changed. Please open an issue: https://github.com/MateuszJuszczyk/t3-openbot/issues`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`
Built: ${to}
In T3 Code Desktop: View > Use Custom Frontend, then pick the folder above.`);
