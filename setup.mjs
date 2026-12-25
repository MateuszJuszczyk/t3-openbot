#!/usr/bin/env node
// Downloads T3 Code at the pinned commit, adds the OpenBot frontend and builds it.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

const here = import.meta.dirname;
const target = resolve(process.argv[2] ?? join(here, "t3code"));
const { t3code } = JSON.parse(readFileSync(join(here, "versions.json"), "utf8"));

function quoteForCmd(arg) {
  if (/^[A-Za-z0-9_./:=+-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

function run(command, args, cwd = target) {
  console.log(`> ${command} ${args.join(" ")}`);
  const PATH = `${join(target, "node_modules/.bin")}${delimiter}${process.env.PATH}`;
  const env = { ...process.env, PATH };
  // On Windows, pnpm is a .cmd/.ps1 wrapper; run it through a shell as one quoted string (avoids DEP0190).
  const result =
    process.platform === "win32" && command === "pnpm"
      ? spawnSync([command, ...args].map(quoteForCmd).join(" "), {
          cwd,
          stdio: "inherit",
          env,
          shell: true,
        })
      : spawnSync(command, args, { cwd, stdio: "inherit", env });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (existsSync(target)) {
  console.error(`${target} already exists. Remove it or pass another folder: node setup.mjs <folder>`);
  process.exit(1);
}

mkdirSync(target, { recursive: true });
run("git", ["init", "-q", "-b", "main"]);
run("git", ["remote", "add", "upstream", t3code.repository]);
run("git", ["fetch", "--depth", "1", "upstream", t3code.commit]);
run("git", ["reset", "-q", "--hard", "FETCH_HEAD"]);
run("git", ["apply", join(here, "t3code.patch")]);
cpSync(join(here, "overlay"), target, { recursive: true });

run("pnpm", ["install", "--frozen-lockfile"]);
// Also downloads OpenBot's source at its pinned tag.
run("node", ["scripts/build-openbot-embed.mjs"]);
run("pnpm", ["exec", "vp", "build"], join(target, "apps/web"));

console.log(`
Built: ${join(target, "apps/web/dist")}
1. Start the connector:  node ${join(target, "scripts/install-openbot-proxy-agent.mjs")}
2. T3 Code Desktop: View > Use Custom Frontend, then pick the folder above.`);
