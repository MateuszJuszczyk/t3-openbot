#!/usr/bin/env node
// Builds the t3-forge mod out of the same sources as the frontend: T3 Code and OpenBot at their pinned versions, and overlay/.
//   node mods/openbot/build.mjs [checkout]     writes mods/openbot/dist/openbot
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

const here = import.meta.dirname, repo = join(here, "../.."), checkout = resolve(process.argv[2] ?? join(repo, "t3code")), out = join(here, "dist/openbot");
const web = join(checkout, "apps/web"), openbot = join(checkout, ".openbot-src"), extension = join(openbot, "apps/browser-extension/src");
const { t3code } = JSON.parse(readFileSync(join(repo, "versions.json"), "utf8"));

function run(command, args, cwd, env = {}) {
  console.log(`> ${command} ${args.join(" ")}`);
  const { status, error } = spawnSync(command, args, { cwd, stdio: "inherit", env: { ...process.env, PATH: `${join(checkout, "node_modules/.bin")}${delimiter}${process.env.PATH}`, ...env } });
  if (error) console.error(error.message);
  if (status !== 0) process.exit(status ?? 1);
}

// The first steps are those of setup.mjs. A folder that is there already is used as it is.
if (!existsSync(checkout)) {
  mkdirSync(checkout, { recursive: true });
  run("git", ["init", "-q", "-b", "main"], checkout);
  run("git", ["remote", "add", "upstream", t3code.repository], checkout);
  run("git", ["fetch", "--depth", "1", "upstream", t3code.commit], checkout);
  run("git", ["reset", "-q", "--hard", "FETCH_HEAD"], checkout);
  run("git", ["apply", join(repo, "t3code.patch")], checkout);
}
cpSync(join(repo, "overlay"), checkout, { recursive: true });
if (!existsSync(join(checkout, "node_modules/.modules.yaml"))) run("pnpm", ["install", "--frozen-lockfile"], checkout);

// The author's own build of OpenBot's client: its styles and its settings pages are used unchanged.
run("node", ["scripts/build-openbot-embed.mjs"], checkout);

const copy = (from, to) => { rmSync(to, { recursive: true, force: true }); cpSync(from, to, { recursive: true }); };
copy(join(here, "src/connection"), join(extension, "t3-openbot-mod"));
copy(join(here, "src"), join(web, "src/openbot-mod"));
cpSync(join(here, "embed.config.mjs"), join(checkout, "openbot-mod.embed.mjs"));
cpSync(join(here, "pages.config.ts"), join(web, "openbot-mod.pages.ts"));
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const PART of ["server", "client"]) run("bunx", ["vite", "build", "--logLevel", "warn", "--config", join(checkout, "openbot-mod.embed.mjs")], openbot, { PART, OUT: out });
// Emitted beside the client once more, but without the author's changes for a page that is not OpenBot's.
rmSync(join(out, "openbot-embed.css"), { force: true });
run("vp", ["build", "--logLevel", "warn", "--config", "openbot-mod.pages.ts"], web, { OUT: out });
const vendor = join(web, "src/openbot/vendor");
for (const name of ["openbot-embed.css", "openbot-embed-host.css", "openbot-settings.mjs", "openbot-settings.css"]) cpSync(join(vendor, name), join(out, name));
// The settings build writes its own chunks, and both use the same avatar assets.
for (const name of ["chunks", "assets"]) if (existsSync(join(vendor, name))) cpSync(join(vendor, name), join(out, name), { recursive: true });
for (const name of ["mod.json", "page.html", "tiles.html", "settings.js"]) cpSync(join(here, "src", name), join(out, name));

// The pages ask for the embed by address; its version in the address keeps an old copy after an update.
const embedPath = join(out, "openbot-embed.mjs");
const ROLLDOWN_PREFIX = "// \\0rolldown/runtime.js\n";
let embedSource = readFileSync(embedPath, "utf8");
if (embedSource.startsWith(ROLLDOWN_PREFIX)) embedSource = embedSource.slice(ROLLDOWN_PREFIX.length);
const version = createHash("sha256").update(embedSource).update(readFileSync(join(out, "openbot-settings.mjs"))).digest("hex").slice(0, 16);
writeFileSync(embedPath, `/* build ${version} */\n${embedSource}`);
for (const name of ["README.md", "LICENSE"]) if (existsSync(join(here, name))) cpSync(join(here, name), join(out, name));

const size = (folder) => readdirSync(folder, { withFileTypes: true }).reduce((sum, entry) => sum + (entry.isDirectory() ? size(join(folder, entry.name)) : statSync(join(folder, entry.name)).size), 0);
console.log(`\nBuilt: ${out} (${Math.round(size(out) / 1e6)} MB)`);
